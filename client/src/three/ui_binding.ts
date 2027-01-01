/**
 * UI 绑定层 —— 把纯逻辑模块的**数据**画到 Canvas2D 覆盖层上,并把输入派发回去。
 *
 * ## 为什么放在 `three/` 而不是 `ui/`
 *
 * `ui/**` 是**纯逻辑**目录(零依赖、可在 node 里直接跑测试)。
 * 本文件碰 DOM(`document`、`CanvasRenderingContext2D`、`AudioContext`),不是纯逻辑,
 * 所以不能放进 `ui/` —— 那会污染该目录的可测性契约。
 *
 * ⚠ 注意:**本文件刻意不 import three**。放进 `three/` 只是因为「绑定层统一在这一个目录」,
 * 与「是否用 three」无关。`three/` 的规则是「**只有**这里**可以** import three」,
 * 不是「这里必须 import three」。分层门禁(`three/**` 之外的模块不得 import three)因此仍然成立。
 *
 * ## 职责边界
 *
 * - **本文件不做任何布局算术**:矩形来自 `ui/panel_layout.ts`(纯函数,已被测试覆盖);
 *   血条布局来自 `ui/boss_hud.layoutHpBar()`;格子内容来自 `ui/inventory.buildView()`。
 * - 本文件只做三件事:`fillRect` / `fillText` / `drawImage`,以及把指针坐标翻译成
 *   「命中了哪个格子」再回调出去。
 *
 * 这样「面板画在哪」是可测的,「怎么画」才归这里 —— 而后者出错的形态是**肉眼可见的**。
 */

import {
  CELL_INSET,
  PANEL_MARGIN,
  type InventoryPanelLayout,
  type PanelRect,
  type PitchPanelLayout,
  bossHudShowsLabels,
  brickRect,
  layoutBlueprintHud,
  layoutBossHudBand,
  layoutEaselPanel,
  layoutInventoryPanel,
  INVENTORY_PAGE_SLOTS,
  layoutPartyPanel,
  layoutPitchPanel,
  /* ★ WS-FND-166:`drawRecipe` 必须读**同一个**布局(修前自己写 w=320/h=…) */
  layoutRecipePanel,
  paletteRect,
  partyRowRect,
  rectVisible,
  shiftBelowCards,
  slotRect,
} from '../ui/panel_layout.ts';
/* ★ WS-FND-166:命中测试的**判定**搬到了 `ui/panel_hit.ts`(纯逻辑、node 里可断言)。
   本文件只做转发 —— 修前它住在 `UiOverlay` 的方法里,而那个类碰 `document`
   ⇒ 「窄屏右边界外的格子永远点不到」这条**一条断言都写不了**。 */
import {
  hitUiPanel,
  type TabCategories,
  type UiHit as PanelUiHit,
  type UiHitArgs,
  type UiHitLayouts,
} from '../ui/panel_hit.ts';
/* ★ WS-FND-166:`prefers-reduced-motion` 也必须覆盖**面板**动画(修前只有摇杆有)。 */
/* ★ WS-FND-170:画布的字号 / 描边 / 配色**唯一来源** —— 与 DOM 层同一个 `ui/a11y.ts`。
   修前这里自己写 `10px`/`9px` 与 `rgba(120,150,210,.42)`(实测 2.09:1;cellEdge 1.52:1),
   同一个屏幕两套可读口径;判据 `tests/WS-FND-170-canvas-a11y.test.ts` 钉住"同源"。 */
import {
  A11Y_BAD, A11Y_BG, A11Y_DIM, A11Y_EDGE, A11Y_MONO_STACK, A11Y_OK, A11Y_TEXT,
  CANVAS_FONT_PX, CANVAS_PANEL_FILL_ALPHA, canvasFontText, rgbaOf,
} from '../ui/a11y.ts';
import { panelAnimAlpha, prefersReducedMotion } from '../ui/mobile_shell.ts';

/* 命中结果的类型现在只有一处定义(`ui/panel_hit.ts`);这里 **re-export**,
   于是 `boot.ts` 的 `import { type UiHit } from './ui_binding.ts'` 不用改。 */
export type { UiHit } from '../ui/panel_hit.ts';
import {
  BUCKETS,
  INVENTORY_SLOTS,
  type InventoryView,
  slotTooltip,
  usedSlotRatio,
} from '../ui/inventory.ts';
import { type RecipeNode, type RecipeTree, sortedLeaves } from '../ui/recipe_tree.ts';
import {
  type BossHudView,
  type HpBarLayout,
  dangerColor,
  hpBarText,
  layoutHpBar,
} from '../ui/boss_hud.ts';
import type { PartyHudView } from '../ui/party_hud.ts';
/* ★ WS-FND-151:模式选择面板的**数据**(纯逻辑)与急行条件清单(三态)。
   本层只按矩形画字 —— 不在绘制层算"当前是哪档 / 哪几条满足"。 */
import type { PartyPanelView } from '../ui/party_panel.ts';
import type { RushReadinessView } from '../ui/rush_readiness.ts';
import { EASEL_SIZE, type PixelEasel, PALETTE_SIZE, paletteColor, paletteLabel } from '../ui/pixel_easel.ts';
import { type PitchInfo, PITCH_TABLE } from '../audio.ts';
import { ATLAS_CELL, ATLAS_COLS, cellIndexFromId } from '../stage/assembly_math.ts';
import { type UiPanel } from '../ui/state_machine.ts';

/* ⚠ 命中结果的类型(`UiHit`)定义在 `ui/panel_hit.ts`(纯逻辑层),
   本文件在文件头 re-export 它 —— 这里**不再**写第二份。 */

/** 覆盖层绘制所需的一切状态 —— 由 `boot.ts` 每帧组装 */
export interface UiDrawState {
  panel: UiPanel;
  /** 打开动画进度 0..1(state_machine.openingProgress) */
  openProgress: number;
  /**
   * 处于拖拽中(源格画虚线 + 目标格画热框)。
   *
   * ★ 第六轮审计 P3:本字段修前**只被赋过值、从没被读过**(`ui_binding` 里
   *   `s.dragging` 命中 0)⇒ 拖拽在画面上与"只是悬停"完全一样。现在它由
   *   `drawInventory` 读(见那边的源格/目标格分支)。
   */
  dragging: boolean;
  /** 拖拽的源格(页内下标;−1 = 没有拖拽) */
  dragFrom: number;
  /** 悬停格(页内下标,−1 = 无) */
  hoverSlot: number;
  view: InventoryView;
  /** 当前的搜索串(空串 = 没在搜)—— 画进背包标题,让"为什么只剩 3 件"可解释 */
  invQuery: string;
  /** 当前激活分类 */
  activeCategory: string | null;
  recipe: RecipeTree | null;
  recipeId: number;
  recipeBatches: number;
  /** 配方缺料提示(空串 = 可合成) */
  recipeNote: string;
  easel: PixelEasel;
  paletteIndex: number;
  /** 音高砖掩码(32 位) */
  pitchMask: number;
  /**
   * 权威 Boss HUD 视图(`ui/boss_hud.bossHudFrom` 的产物;`null` = 没有 boss)。
   *
   * ★ 第六轮审计 P1:修前这里是 `BossDef | null` + 一个**本地伪造**的 `bossHp`
   *   (boot 里按 `dt * baseHp * 0.035` 递减)。现在血量/上限/阶段/预警形状
   *   全在这份视图里,本层只做布局 —— 没有再算一遍的余地。
   */
  boss: BossHudView | null;
  bossGhost: number;
  /** 首领栏要让开的界面节点(屏幕像素)。没有首领时给空表。 */
  bossCards?: readonly { left: number; right: number; top: number; bottom: number }[];
  /**
   * 派对 / 比分(`ui/party_hud.partyHudOf` 的产物)。
   *
   * ★ 第六轮审计 P1:`meta.partyMode/partyTimer/scoreA/scoreB` 修前零读者
   *   ⇒ 派对进行中屏幕上没有任何提示。`text` 为空串表示没在派对,不画。
   */
  party: PartyHudView;
  /**
   * ★ WS-FND-151:模式选择面板(`ui/party_panel.partyPanelOf` 的产物)。
   *
   * `panel === 'PARTY'` 时才画;内容全部来自它 —— 本层不自己数模式有几档
   * (档数来自冻结层 `PARTY_MODES`,面板与词表因此不可能对不上)。
   */
  partyPanel: PartyPanelView;
  /** 最近一次选中模式的结果(空串 = 还没选过;来自入口的 `status`,不是本地编的话) */
  partyModeNote: string;
  /**
   * ★ WS-FND-151:急行开工条件清单(三态)。
   *
   * 数据来自权威状态;拿不到就报 `unknown` —— **不假装 0**(假装会让玩家
   * 反复去拆/重建一个其实早就满足的条件)。
   */
  rush: RushReadinessView;
  /** 预警圈提示文本(空串 = 不画) */
  telegraphNote: string;
  /**
   * 预警圈屏幕多边形 —— 由 `boss_hud.buildTelegraph(spec, cam)` 产出。
   *
   * ⚠ 顶点来自 `boss_hud`(纯逻辑、已被测试覆盖),本层只负责 `moveTo/lineTo`。
   * 不在这里重算几何 —— 那会让「圆环半径」这类算术脱离测试。
   */
  telegraphRing: { x: number; y: number }[];
  /** Distinct native wildlife forecasts, never substituted for the Boss ring. */
  valleyCrabWarnings?:readonly (readonly {x:number;y:number}[])[];
  /**
   * 预警圈的**内圈**(仅 ANNULUS/CROSS 副臂非空)。
   *
   * ## 为什么必须单独传进来(实测踩过)
   *
   * 只填外圈多边形会把一个**圆环**画成**实心圆盘** —— 第一版就是这样,
   * 结果地面预警"圈"变成一大坨橙色实心块,把立牌全糊住了。
   * `TelegraphGeometry` 本来就把内圈单独给了(`inner`),照原样用即可。
   *
   * 绘制时用 `fill('evenodd')`:外圈顺时针 + 内圈逆时针 ⇒ 中间被挖空,
   * 这才是「环形果冻波」该有的样子。
   */
  telegraphInner: { x: number; y: number }[];
  /**
   * ★ WS-FND-298:蓝图拖拽选区的**屏幕多边形**(空数组 = 没有选区 / 不画)。
   *
   * 与预警圈同一口径:顶点由 `ui/blueprint.ts#dragOutlineScreen(bpDrag, cameraAtFocus())` 在主循环里
   * 用**本帧**的覆盖层相机算好(经 `iso_camera.projectGridToScreen`,288 已把这台相机的原点与 zoom
   * 对齐真 three 相机),本层只负责 `moveTo / lineTo`,不在画布层重算几何。
   * 修前玩家拖蓝图只会在顶条看到「W×H / 格数」文字,画面里没有框。
   */
  blueprintOutline: { x: number; y: number }[];
  /** 蓝图提示(空串 = 不画) */
  blueprintNote: string;
  /** 组合键提示 */
  keysHint: string;
}

/**
 * 面板配色 —— ★ WS-FND-170:达标色板**全部来自 `ui/a11y.ts`**(这里一个颜色字面量都不写)。
 *
 * 修前这两道描边是手写的半透明色,压在面板底上实测:
 * ```
 * panelEdge rgba(120,150,210,.42) ⇒ 2.09:1
 * cellEdge  rgba(140,170,225,.22) ⇒ 1.52:1   (WCAG 1.4.11 要求非文本 ≥ 3:1)
 * ```
 * 现在两者都是 `A11Y_EDGE`(#7f9dc9):压 `A11Y_BG` 是 6.26:1,
 * 压**最坏情况**的面板底(0.94 不透明度叠在白场景上)仍有 5.32:1。
 */
const C = {
  panelBg: rgbaOf(A11Y_BG, CANVAS_PANEL_FILL_ALPHA),
  panelEdge: A11Y_EDGE,
  title: A11Y_TEXT,
  dim: A11Y_DIM,
  cellBg: 'rgba(255,255,255,.05)',
  cellEdge: A11Y_EDGE,
  hot: 'rgba(255,220,140,.95)',
  /** 拖拽源格的描边(比 `hot` 淡:它不是"目标",只是"正在被搬") */
  hotGhostLine: 'rgba(255,220,140,.45)',
  ok: A11Y_OK,
  bad: A11Y_BAD,
  hp: '#e2564a',
  hpGhost: 'rgba(255,255,255,.30)',
  tabOn: 'rgba(255,220,140,.92)',
} as const;

/** 等宽字体栈(与 HUD 一致) */
/** 等宽字体栈(★ WS-FND-170:与 DOM 层用**同一个**常量,不再各写一份) */
const MONO = A11Y_MONO_STACK;
/**
 * 画布字号的**唯一来源** —— 串由 `ui/a11y.ts` 的 `canvasFontText()` 生成。
 *
 * 修前这里是 9 / 10 / 11 / 12px 四档字面量(分类标签 10px、音名 9px),
 * 而 DOM 层的基线是 13px ⇒ 同一个屏幕两套可读口径。
 * ⚠️ 代价如实写:面板布局(`ui/panel_layout.ts`)的行高/行宽是按 9–12px 算的,
 *    统一到 13px 后长行会更早压到边界 —— 可读性优先,而布局不归本层(不在本层写域)。
 */
const FONT = canvasFontText(CANVAS_FONT_PX);

/**
 * ★ WS-FND-166:背包的分类标签 —— **绘制与命中同一份**。
 *
 * 顺序就是命中区(每个标签的 x 由 `tabStrip.w / length` 平分)⇒ 两处各写一份
 * 会让"点上去选中了隔壁那个分类",而这种错位看起来只是"偶尔点不准"。
 */
const INVENTORY_TABS: readonly { category: string | null; label: string; color: string }[] = [
  { category: null, label: '全部', color: '#dcd2b8' },
  ...BUCKETS.map((b) => ({ category: b.category as string | null, label: b.label, color: b.color })),
];

/** 邻格两个标签之间至少空这么宽,否则两字简称会连成一串。 */
const TAB_LABEL_GAP_PX = 6;

/** 窄屏标签用的两字简称(键是桶的全名)。 */
const SHORT_TAB_LABELS: Readonly<Record<string, string>> = {
  自然矿物: '矿物', 半成品: '材料', 工具专精: '工具', 整蛊玩具: '玩具', 地表铺装: '地面', 建筑构件: '建筑',
  电路物流: '电路', 家具设备: '家具', 料理时装: '料理', 时装头饰: '时装', 战斗祭品: '祭品', 炼金造物: '炼金',
};

/** WS-FND-906:一个分类标签在宽 `tabW` 的格子里画成哪几行:放得下画全名,否则用两字简称,仍放不下就一字一行竖排。 */
export function inventoryTabLabelLines(label: string, tabW: number): readonly string[] {
  const fits = (text: string): boolean => text.length * CANVAS_FONT_PX + TAB_LABEL_GAP_PX <= tabW;
  if (fits(label)) return [label];
  const short = SHORT_TAB_LABELS[label] ?? label;
  return fits(short) ? [short] : [...short];
}

/** 标签的**类别序列**(喂给 `ui/panel_hit.ts` 的命中判定;导出给 `boot.uiHitAt`) */
export function inventoryTabCategories(): TabCategories {
  return INVENTORY_TABS.map((t) => t.category);
}

function roundRect(ctx: CanvasRenderingContext2D, r: PanelRect, radius = 6): void {
  const rr = Math.min(radius, r.w / 2, r.h / 2);
  ctx.beginPath();
  ctx.moveTo(r.x + rr, r.y);
  ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, rr);
  ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, rr);
  ctx.arcTo(r.x, r.y + r.h, r.x, r.y, rr);
  ctx.arcTo(r.x, r.y, r.x + r.w, r.y, rr);
  ctx.closePath();
}

function fillPanel(ctx: CanvasRenderingContext2D, r: PanelRect, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  roundRect(ctx, r, 8);
  ctx.fillStyle = C.panelBg;
  ctx.fill();
  ctx.strokeStyle = C.panelEdge;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

/** 覆盖层渲染器:持有 canvas、图集、当前布局 */
export class UiOverlay {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private atlas: HTMLImageElement | null = null;
  private w = 0;
  private h = 0;
  private inv!: InventoryPanelLayout;
  private recipeInv!: InventoryPanelLayout;
  private pitch!: PitchPanelLayout;
  /** 最近一次绘制的背包布局(命中测试要用同一份,避免两处各算一次) */
  private lastInvLayout: InventoryPanelLayout | null = null;
  private paintedOwnedBackpack: InventoryView | null = null;
  private panelSink: ((panel: UiPanel) => void) | null = null;
  private reportedPanel: UiPanel | null = null;
  private panelSyncFailed = false;

  /** 所有切换入口都经过绘制。新接收方从下次完整画面起同步,不重放上一人的视图。 */
  setPaintedPanelSink(fn: ((panel: UiPanel) => void) | null): void {
    this.panelSink = fn;
    this.panelSyncFailed = false;
    this.reportedPanel = null;
  }

  /**
   * ★ WS-FND-166:`prefers-reduced-motion` —— **面板动画也在它管辖范围内**。
   *
   * 修前只有摇杆(`ui/joystick_ui.ts`)读了这条偏好;面板照旧淡入并上移。
   * 在**构造时**取一次(这个偏好不会在一次会话里频繁变,而每帧问一次
   * `matchMedia` 会在渲染循环里多一次样式重算)。
   */
  private readonly reduceMotion: boolean = false;

  constructor(container: HTMLElement) {
    this.reduceMotion = prefersReducedMotion(
      typeof window === 'undefined' ? null : window,
    );
    this.canvas = document.createElement('canvas');
    /* 覆盖层**不吃指针事件**:世界拖动/拾取仍走 window,避免面板把镜头锁死 */
    this.canvas.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:20;';
    this.canvas.id = 'ui_overlay';
    container.appendChild(this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas2D 上下文不可用');
    this.ctx = ctx;
    this.resize(window.innerWidth, window.innerHeight);
  }

  setAtlas(img: HTMLImageElement | null): void {
    this.atlas = img;
  }

  get hasAtlas(): boolean {
    return this.atlas !== null;
  }

  resize(w: number, h: number): void {
    this.paintedOwnedBackpack = null;
    const dpr = Math.min(window.devicePixelRatio, 2);
    this.w = w;
    this.h = h;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const showingRecipe = this.lastInvLayout !== null && this.lastInvLayout === this.recipeInv;
    this.inv = layoutInventoryPanel(w, h);
    this.recipeInv = layoutInventoryPanel(w, h, true);
    this.lastInvLayout = showingRecipe ? this.recipeInv : null;
    this.pitch = layoutPitchPanel(w, h);
  }

  /** 背包布局(命中测试与绘制共用同一份) */
  get invLayout(): InventoryPanelLayout {
    return this.lastInvLayout ?? this.inv;
  }

  /** ★ WS-FND-166:音高布局(同上 —— 命中读的就是绘制用的那一份) */
  get pitchLayout(): PitchPanelLayout {
    return this.pitch;
  }

  /* ────────────────────── 绘制 ────────────────────── */

  hasPaintedOwnedBackpack(view: InventoryView): boolean {
    return this.paintedOwnedBackpack === view && this.lastInvLayout === this.inv && this.canvas.isConnected;
  }

  draw(s: UiDrawState): void {
    this.paintedOwnedBackpack = null;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    /* 打开动画:整体淡入,进度来自 state_machine.openingProgress。
       ★ WS-FND-166:reduced-motion ⇒ 恒 1(直接出现,不淡入;判定在 `ui/mobile_shell.ts`) */
    const a = panelAnimAlpha(s.openProgress, this.reduceMotion);

    /* 预警圈画在最底层:它属于世界,不属于面板 */
    this.drawValleyCrabWarnings(s);
    this.drawTelegraphRing(s, a);
    /* ★ WS-FND-298:蓝图选区轮廓同属世界,画在预警圈之后、面板之前(面板盖得住它) */
    this.drawBlueprintOutline(s);
    if (s.panel === 'INVENTORY' || s.panel === 'RECIPE_TREE') {
      this.lastInvLayout = s.panel === 'RECIPE_TREE' ? this.recipeInv : this.inv;
      this.drawInventory(s, a);
    } else {
      this.lastInvLayout = null;
    }
    if (s.panel === 'RECIPE_TREE' && s.recipe) this.drawRecipe(s, a);
    if (s.panel === 'PIXEL_EASEL') this.drawEasel(s, a);
    if (s.panel === 'PITCH_EDITOR') this.drawPitch(s, a);
    if (s.panel === 'PARTY') this.drawParty(s, a);
    this.drawBoss(s, a);
    this.drawNotes(s, a);
    if (s.panel === 'INVENTORY' && s.view.owned?.state === 'shown' && a > 0) this.paintedOwnedBackpack = s.view;
    /* 同一帧送出面板名,让 DOM 避让和触点随画布一起切换。 */
    const sink = this.panelSink;
    if (sink && s.panel !== this.reportedPanel) {
      try {
        sink(s.panel);
        this.panelSyncFailed = false;
        if (this.panelSink === sink) this.reportedPanel = s.panel;
      } catch (error) {
        /* 网页控件异常不能打断下一帧。记录一次,下一帧重试当前状态。 */
        if (!this.panelSyncFailed) console.warn('触屏面板同步失败', error);
        this.panelSyncFailed = true;
        this.reportedPanel = null;
      }
    }
  }

  private drawValleyCrabWarnings(s:UiDrawState):void {
    const rings=s.valleyCrabWarnings;
    if(!rings?.length)return;
    const ctx=this.ctx;
    ctx.save();
    ctx.fillStyle='rgba(246,154,52,.36)';
    ctx.strokeStyle='rgba(255,181,86,.97)';
    ctx.lineWidth=2;
    for(const ring of rings){
      if(ring.length<3)continue;
      ctx.beginPath();
      ring.forEach((p,i)=>i===0?ctx.moveTo(p.x,p.y):ctx.lineTo(p.x,p.y));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 地面预警圈:多边形顶点全部来自 boss_hud.buildTelegraph */
  private drawTelegraphRing(s: UiDrawState, a: number): void {
    if (s.telegraphRing.length < 3) return;
    const ctx = this.ctx;
    const trace = (poly: { x: number; y: number }[]): void => {
      poly.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
    };
    ctx.save();
    ctx.globalAlpha = a;
    ctx.beginPath();
    trace(s.telegraphRing);
    /* 有内圈 ⇒ 用 evenodd 把中间挖空,画成真正的「环」而不是实心盘 */
    if (s.telegraphInner.length >= 3) trace(s.telegraphInner);
    ctx.fillStyle = dangerColor(0.55);
    ctx.fill(s.telegraphInner.length >= 3 ? 'evenodd' : 'nonzero');
    /* 内外圈各描一道边,让环的边界清晰(实心盘时只有一道外沿,看不出是环) */
    ctx.strokeStyle = 'rgba(255,90,70,.95)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    trace(s.telegraphRing);
    ctx.stroke();
    if (s.telegraphInner.length >= 3) {
      ctx.beginPath();
      trace(s.telegraphInner);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * ★ WS-FND-298:蓝图拖拽选区的轮廓 —— 半透明填充 + 描边,顶点全部来自 `UiDrawState.blueprintOutline`。
   *
   * 色取蓝图顶条(`drawNotes` 里 `rgba(140,190,255,…)`)那一组蓝,不新增色表;
   * 不乘面板淡入的 `a`:轮廓属于世界、随拖拽出现,与面板开合无关。
   * 少于 3 个顶点 = 没有选区,什么都不画(`dragOutlineScreen` 对点击 / 空选区返回 `[]`)。
   */
  private drawBlueprintOutline(s: Pick<UiDrawState, 'blueprintOutline'>): void {
    const poly = s.blueprintOutline;
    if (poly.length < 3) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    poly.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = 'rgba(140,190,255,.22)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(140,190,255,.95)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  private drawInventory(s: UiDrawState, a: number): void {
    const ctx = this.ctx;
    /* ★ 第六轮审计 P3:`invLayout` 这个 getter 修前**零读者**(绘制层直接用私有
       `this.inv`,命中测试用 `lastInvLayout` —— 三条路各读各的)。现在绘制也用
       那一个正规出口:布局只有一份,不再有"画的和点的不是同一个矩形"的余地。 */
    const L = this.invLayout;
    fillPanel(ctx, L.panel, a);

    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = FONT;
    ctx.fillStyle = C.title;
    ctx.textBaseline = 'middle';
    const total = INVENTORY_SLOTS;
    /* ★ 搜索串与图集状态都画进标题:
       · 没有它,"为什么只剩 3 件"是**不可解释**的(搜索把其余的都滤掉了);
       · `hasAtlas === false` 时格子是色块占位,标题必须说出来(否则玩家以为图挂了)。 */
    const queryNote = s.invQuery === '' ? '' : `  ·  搜索"${s.invQuery}"`;
    const atlasNote = this.hasAtlas ? '' : '  ·  无图集(色块占位)';
    const owned = s.view.owned;
    if (owned !== undefined) {
      const title = owned.state === 'waiting' ? '背包尚未同步' :
        `当前背包 ${owned.total}/${owned.capacity} 件${queryNote}`;
      ctx.fillText(title, L.title.x, L.title.y + L.title.h / 2, L.title.w);
    } else {
      ctx.fillText(
        `背包  ${s.view.visibleCount}/${total} 件  ·  已用 ${(usedSlotRatio(s.view.visibleCount) * 100).toFixed(0)}%${queryNote}${atlasNote}`,
        L.title.x, L.title.y + L.title.h / 2, L.title.w,
      );
    }

    /* 分类标签条:12 个分类,按桶宽平分(★ WS-FND-166:与命中用**同一份** `INVENTORY_TABS`) */
    const tabs = INVENTORY_TABS;
    const tabW = L.tabStrip.w / tabs.length;
    ctx.font = FONT;
    ctx.textAlign = 'center';
    for (let i = 0; i < tabs.length; i += 1) {
      const t = tabs[i]!;
      const x = L.tabStrip.x + i * tabW;
      const on = s.activeCategory === t.category;
      ctx.globalAlpha = on ? a : a * 0.55;
      ctx.fillStyle = on ? C.tabOn : C.dim;
      /* ★ WS-FND-906:手机上一格只有二十几像素,四个字会叠到邻格。装不下就换两字简称,
         简称横着还放不下就上下叠。只改画法:命中仍按整格平分。 */
      const cx = x + tabW / 2, cy = L.tabStrip.y + L.tabStrip.h / 2;
      const lines = inventoryTabLabelLines(t.label, tabW);
      lines.forEach((line, k) => ctx.fillText(line, cx, cy + (k - (lines.length - 1) / 2) * CANVAS_FONT_PX));
    }
    ctx.textAlign = 'left';
    ctx.globalAlpha = a;

    /* 格子：view.slots 已按当前页切片，画格只读页内下标。 */
    for (let i = 0; i < L.cols * L.rows; i += 1) {
      const r = slotRect(L, i);
      const sl = s.view.slots[i];
      ctx.fillStyle = C.cellBg;
      ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
      const isSource = s.dragging && i === s.dragFrom;
      const isHover = i === s.hoverSlot;
      ctx.strokeStyle = isHover ? C.hot : (isSource ? C.hotGhostLine : C.cellEdge);
      ctx.lineWidth = isHover ? 2 : 1;
      ctx.strokeRect(r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3);
      /* ★ 拖拽中的源格画虚线框:否则"拿起来了"在画面上与"只是悬停"一样
         (`s.dragging` 修前就是那个"算了不读"的字段)。 */
      if (isSource) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = C.hot;
        ctx.lineWidth = 1;
        ctx.strokeRect(r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3);
        ctx.restore();
      }

      if (!sl?.visible) continue;
      this.drawItemIcon(sl.item.id, r);
      if (owned !== undefined && sl.ownedCount !== undefined) {
        ctx.save();
        const right = r.x + r.w - 2;
        if (this.hasAtlas && cellIndexFromId(sl.item.id) < 0) {
          ctx.fillStyle = C.dim;
          ctx.fillText('◇', r.x + 2, r.y + r.h / 2, Math.max(1, r.w / 2));
        }
        // Very small landscape tiles still get the exact count in the tap detail.
        /* 只有 1 件时不画件数(和快捷栏一样):小格子上一个「1」就盖掉图标一大块(G104);点按详情仍写 ×1。 */
        if (sl.ownedCount > 1 && r.w >= 14 && r.h >= 16) {
          ctx.textAlign = 'right';
          ctx.textBaseline = 'bottom';
          const qty = String(sl.ownedCount);
          /* 数量只描边、不垫实心底块:320 宽的格子只有 18px,11px 高的底块会把小图标挡掉一角(G104)。 */
          ctx.strokeStyle = C.cellBg;
          ctx.lineWidth = 3;
          ctx.lineJoin = 'round';
          ctx.strokeText(qty, right, r.y + r.h - 2, r.w - 4);
          ctx.fillStyle = C.title;
          ctx.fillText(qty, right, r.y + r.h - 2, r.w - 4);
        }
        ctx.restore();
      }
      /* 拖拽中的源格:图标变半透明 —— "它正在被搬走"必须看得出来 */
      if (isSource) {
        ctx.save();
        ctx.globalAlpha = a * 0.35;
        ctx.fillStyle = C.cellBg;
        ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
        ctx.restore();
      }
    }
    if (owned !== undefined) {
      const box = L.pager, yl = box.y + box.h / 2;
      const chosen = s.hoverSlot < 0 ? undefined : s.view.slots[s.hoverSlot];
      const name = chosen?.ownedCount !== undefined ? `${chosen.item.name} ×${chosen.ownedCount}` :
        owned.state === 'waiting' ? '等待本次背包读数' : owned.total === 0 ? '本次背包帧未列出物品' :
        s.view.visibleCount === 0 ? '没有符合筛选的物品' : '点物品查看名称和件数';
      ctx.fillStyle = C.title;
      if (s.view.pageCount > 1) {
        const edge = Math.min(50, Math.floor(box.w / 4));
        ctx.textAlign = 'center';
        ctx.fillText('上一页', box.x + edge / 2, yl, edge);
        ctx.fillText('下一页', box.x + box.w - edge / 2, yl, edge);
        ctx.fillText(`${s.view.page + 1}/${s.view.pageCount} · ${name}`, box.x + box.w / 2, yl, Math.max(1, box.w - edge * 2));
      } else {
        ctx.fillText(name, box.x, yl, box.w);
      }
    }
    ctx.restore();
  }

  /** 把图集里该物品的精灵画进格子 */
  private drawItemIcon(itemId: number, r: PanelRect): void {
    const ctx = this.ctx;
    if (!this.atlas) {
      /* 无图集时的降级:画一个色块而不是留空 —— 空白会让人以为「UI 没生效」 */
      ctx.fillStyle = 'rgba(200,220,255,.35)';
      ctx.fillRect(r.x + CELL_INSET, r.y + CELL_INSET, r.w - CELL_INSET * 2, r.h - CELL_INSET * 2);
      return;
    }
    const cell = cellIndexFromId(itemId);
    if (cell < 0) return;
    const col = cell % ATLAS_COLS;
    const row = Math.floor(cell / ATLAS_COLS);
    const box = r.w - CELL_INSET * 2;
    ctx.drawImage(
      this.atlas,
      col * ATLAS_CELL, row * ATLAS_CELL, ATLAS_CELL, ATLAS_CELL,
      r.x + CELL_INSET, r.y + CELL_INSET, box, box,
    );
  }

  private drawRecipe(s: UiDrawState, a: number): void {
    const ctx = this.ctx;
    const tree = s.recipe!;
    /**
     * ★ WS-FND-166:**宽度/高度/行数全部来自布局**(修前这里自己写 `w = 320`、
     * `h = 30 + rows*18 + 74`,而命中用的是 `panel_layout` 的另一份 ⇒
     * 视口 < 336 时"画出来的地方点不到、点得到的地方没画")。
     */
    const L = layoutRecipePanel(this.w, this.h, tree.nodeCount);
    const panel = L.panel;
    const rowsN = L.visibleRows;
    fillPanel(ctx, panel, a);

    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = FONT;
    ctx.fillStyle = C.title;
    ctx.textBaseline = 'top';
    ctx.fillText(`配方  #${s.recipeId} ×${s.recipeBatches}`, L.title.x, panel.y + 8, L.title.w);

    /* 缺料提示:来自 checkCraft/missingReport(不是自己拼的字符串) */
    ctx.font = FONT;
    ctx.fillStyle = s.recipeNote ? C.bad : C.ok;
    ctx.fillText(s.recipeNote || '材料齐备,可合成', L.title.x, panel.y + 26, L.title.w);

    /* 叶子清单:来自 sortedLeaves;行矩形来自布局(行高只有一个出处) */
    ctx.fillStyle = C.dim;
    const materials = sortedLeaves(tree);
    const leaves = materials.slice(0, rowsN);
    for (let i = 0; i < leaves.length; i += 1) {
      const row = L.rows[i];
      if (row === undefined) break;
      ctx.fillText(`· ${leaves[i]!.name} ×${leaves[i]!.need}`, row.rect.x + 4, row.rect.y + 4, row.rect.w - 8);
    }
    /* 加工台 + 节点/深度:**底部信息带**里(高度由布局显式留出,见 `RECIPE_FOOTER_H`) */
    const st = tree.stations.length > 0 ? `加工台 ${tree.stations.join(', ')}` : '无需加工台';
    ctx.fillStyle = C.dim;
    const tailY = panel.y + panel.h - PANEL_MARGIN - 32;
    ctx.fillText(st, L.title.x, tailY, L.title.w);
    const summary = materials.length > rowsN ? `另有 ${materials.length - rowsN} 种材料` :
      `节点 ${tree.nodeCount} · 深度 ${tree.maxDepth}`;
    ctx.fillText(summary + (tree.hasCycle ? ' · 有环!' : ''), L.title.x, tailY + 17, L.title.w);
    ctx.restore();
  }

  private drawEasel(s: UiDrawState, a: number): void {
    const ctx = this.ctx;
    const L = layoutEaselPanel(this.w, this.h);
    fillPanel(ctx, L.panel, a);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = FONT;
    ctx.fillStyle = C.title;
    ctx.textBaseline = 'top';
    ctx.fillText(`像素画架 ${EASEL_SIZE}×${EASEL_SIZE} · 覆盖 ${(s.easel.coverage() * 100).toFixed(0)}%`, L.title.x, L.title.y + 6);

    /* 16×16 画布 */
    ctx.strokeStyle = C.panelEdge;
    ctx.strokeRect(L.canvas.x - 1, L.canvas.y - 1, L.canvas.w + 2, L.canvas.h + 2);
    /*
     * ⚠ `PixelEasel.snapshot()` 返回的是**裸的 256 长度数组**(Int8Array),
     * 不是 `{pixels, rows}` 对象 —— 我第一版按对象取 `.pixels[0]`,直接抛
     * `TypeError: Cannot read properties of undefined (reading '0')`,
     * 整个页面被错误层接管(截图只剩一行红字)。
     *
     * 用 `toIndices()`:`−1` = 透明,`0..31` = 调色盘下标,语义与绘制需求完全对应。
     */
    const pixels = s.easel.toIndices();
    for (let y = 0; y < EASEL_SIZE; y += 1) {
      for (let x = 0; x < EASEL_SIZE; x += 1) {
        const idx = pixels[y * EASEL_SIZE + x]!;
        if (idx < 0) continue;
        const rgb = PALETTE_RGB[idx] ?? { r: 255, g: 255, b: 255 };
        ctx.fillStyle = `rgb(${rgb.r},${rgb.g},${rgb.b})`;
        ctx.fillRect(L.canvas.x + x * L.pixel, L.canvas.y + y * L.pixel, L.pixel, L.pixel);
      }
    }

    /* 调色盘 32 色 */
    for (let i = 0; i < PALETTE_SIZE; i += 1) {
      const r = paletteRect(L, i);
      const rgb = PALETTE_RGB[i] ?? { r: 255, g: 255, b: 255 };
      ctx.fillStyle = `rgb(${rgb.r},${rgb.g},${rgb.b})`;
      ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
      ctx.strokeStyle = i === s.paletteIndex ? C.hot : C.cellEdge;
      ctx.lineWidth = i === s.paletteIndex ? 2 : 1;
      ctx.strokeRect(r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3);
    }
    ctx.fillStyle = C.dim;
    ctx.font = FONT;
    /* 当前色标签画在**调色盘右侧的空白处**,不是画布右边 ——
       画布右边就是面板外了(第一版把「当前色 #D8B98C」写到了草地上)。
       用 `palette` 的右边界 + 一个内边距定位,仍在面板内。 */
    ctx.fillText(
      `当前色 ${paletteLabel(s.paletteIndex)}`,
      L.palette.x + L.palette.w + 10,
      L.palette.y + 8,
    );

    /* 工具条 */
    ctx.font = FONT;
    ctx.fillStyle = C.dim;
    ctx.fillText(`[Z] 撤销(${s.easel.undoCount})  [Y] 重做(${s.easel.redoCount})  [X] 清空  [C] 填充`, L.toolbar.x, L.toolbar.y + 8);
    ctx.restore();
  }

  private drawPitch(s: UiDrawState, a: number): void {
    const ctx = this.ctx;
    const L = this.pitch;
    fillPanel(ctx, L.panel, a);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = FONT;
    ctx.fillStyle = C.title;
    ctx.textBaseline = 'top';
    ctx.fillText('八音盒音高砖 2×16 = 32 档', L.title.x, L.title.y + 6);
    for (const info of PITCH_TABLE) {
      const r = brickRect(L, info.index);
      if (!r) continue;
      const on = (s.pitchMask & (1 << (info.index % 32))) !== 0;
      ctx.fillStyle = on ? 'rgba(255,220,140,.85)' : C.cellBg;
      ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
      ctx.strokeStyle = C.cellEdge;
      ctx.lineWidth = 1;
      ctx.strokeRect(r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3);
      ctx.save();
      ctx.fillStyle = on ? '#221a08' : C.dim;
      ctx.font = FONT;
      /* 竖排音名:旋转 −90° 后,**必须把基线设为 middle、对齐设为 center**,
         否则默认的 `top`/`start` 会让文字偏向一侧、糊在砖块边上。
         (drawPitch 开头设过 textBaseline='top',这里要显式覆盖。) */
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(info.noteName, 0, 0);
      ctx.restore();
      /* 恢复外层约定(left/top),避免影响后续 fillText */
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
    }
    ctx.fillStyle = C.dim;
    ctx.font = FONT;
    /* 用 layout 导出的 `footer` 矩形定位 —— 不用 `panel.h - 20` 自己算,
       那样会在砖块行数变化时再次压到砖上(初版实测过)。 */
    ctx.fillText(`已选 ${popcount(s.pitchMask)} 档 / 共 32 档`, L.footer.x, L.footer.y + 6);
    ctx.restore();
  }

  /**
   * ★ WS-FND-151:派对**模式选择面板**。
   *
   * 内容全部来自 `partyPanelOf()`(纯逻辑、可单测):档位、名字、规则、当前档、
   * 光标全在那边算好;本层只做 `fillRect` / `fillText`
   * —— 在绘制层再数一次"第几档"就是第二份实现,而它会与词表漂。
   */
  private drawParty(s: UiDrawState, a: number): void {
    const ctx = this.ctx;
    const p = s.partyPanel;
    const L = layoutPartyPanel(this.w, this.h, p.rows.length);
    fillPanel(ctx, L.panel, a);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textBaseline = 'top';
    ctx.font = FONT;
    ctx.fillStyle = C.title;
    ctx.fillText('派对 · 选择后全房生效', L.title.x, L.title.y + 6, L.title.w);
    /* 当前档:来自权威 `meta.partyMode`;没选时用警示色说出来(否则玩家以为已选) */
    ctx.font = FONT;
    ctx.fillStyle = p.currentName === null ? C.bad : C.ok;
    ctx.textAlign = 'right';
    ctx.fillText(p.currentText, L.current.x + L.current.w, L.current.y + 6, L.current.w);
    ctx.textAlign = 'left';

    for (let i = 0; i < L.visibleRows; i += 1) {
      const r = partyRowRect(L, i);
      const row = p.rows[i];
      if (r === null || row === undefined) continue;
      ctx.fillStyle = row.cursor ? 'rgba(255,220,140,.16)' : C.cellBg;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = row.cursor ? C.hot : (row.current ? C.ok : C.cellEdge);
      ctx.lineWidth = row.cursor ? 2 : 1;
      ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
      ctx.font = FONT;
      ctx.fillStyle = row.current ? C.ok : C.title;
      ctx.fillText(
        `${row.mode}. ${row.name}  ${row.players}  ${row.current ? '● 当前' : '○ 可选'}`,
        r.x + 8, r.y + 5, r.w - 16,
      );
      ctx.font = FONT;
      ctx.fillStyle = C.dim;
      ctx.fillText(row.rule, r.x + 8, r.y + 25, r.w - 16);
    }

    ctx.font = FONT;
    ctx.fillStyle = s.partyModeNote === '' ? C.dim : C.ok;
    const scroll = L.scrollable ? `(还有 ${p.rows.length - L.visibleRows} 档没画下:窗口太矮)` : '';
    ctx.fillText(
      `${p.hint}${scroll === '' ? '' : `  ·  ${scroll}`}${s.partyModeNote === '' ? '' : `  ·  ${s.partyModeNote}`}`,
      L.footer.x, L.footer.y + 5, L.footer.w,
    );
    ctx.restore();
  }

  private drawBoss(s: UiDrawState, a: number): void {
    if (!s.boss) return;
    const ctx = this.ctx;
    /* ★ 第六轮审计 P1:血量取自**权威视图**(`s.boss.hp`,来自 `RoomState.bosses`),
       不再是 boot 里那个按 `dt * baseHp * 0.035` 本地递减的假值。
       `layoutHpBar` 只负责条内几何(width/ticks/ratio);阶段名走线上 `phase`,
       不在这里按 `hpThreshold` 重算(否则"刻度"与"阶段名"会有两套并行逻辑)。 */
    const L: HpBarLayout = layoutHpBar(s.boss.baseHp, s.boss.hp, this.w, s.boss.phases);
    /* ★ 第六轮审计 P3:`panel_layout.layoutBossHudBand` 修前零读者(本文件自己
       手算 `(viewportW - w)/2`)。它算的正是同一件事 —— 现在只有一份。 */
    const band = layoutBossHudBand(this.w, this.h);
    ctx.save();
    ctx.globalAlpha = a;
    /* 背景框 */
    const pad = 6;
    const box: PanelRect = { x: band.x - pad, y: band.y - pad - 20, w: band.w + pad * 2, h: band.h + pad * 2 + 20 };
    /* G93:首领栏贴顶(上边距由 WS-09 钉住),手机竖屏上和顶部按钮同一行;整段挪到压不着界面的高度。 */
    const shift = shiftBelowCards(box, s.bossCards ?? []);
    if (shift > 0) ctx.translate(0, shift);
    fillPanel(ctx, box, a * 0.92);

    ctx.font = FONT;
    ctx.fillStyle = C.title;
    ctx.textBaseline = 'top';
    const labels = bossHudShowsLabels(this.w);
    ctx.fillText(labels ? `${s.boss.name}  Lv.${s.boss.level}` : s.boss.name, box.x + pad, box.y + 4);

    /* 残影(先画掉的血,再画当前血) */
    ctx.fillStyle = C.hpGhost;
    ctx.fillRect(L.x, L.y, L.width * Math.max(0, Math.min(1, s.bossGhost)), L.height);
    ctx.fillStyle = C.hp;
    ctx.fillRect(L.x, L.y, L.width * L.ratio, L.height);
    ctx.strokeStyle = C.panelEdge;
    ctx.strokeRect(L.x + 0.5, L.y + 0.5, L.width - 1, L.height - 1);

    /* 阶段刻度:位置来自 layoutHpBar 的 ticks */
    ctx.fillStyle = 'rgba(255,255,255,.65)';
    for (const t of L.ticks) ctx.fillRect(t, L.y, 1, L.height);

    /* 血量文本 + 当前阶段名 —— 两者都是**线上**字段(s.boss.hp / s.boss.phaseName) */
    ctx.font = FONT;
    ctx.fillStyle = '#fff';
    ctx.fillText(hpBarText(Math.round(s.boss.hp), s.boss.baseHp), L.x + 6, L.y + 3);
    ctx.fillStyle = C.dim;
    if (s.boss.phaseName !== '') {
      if (labels) ctx.fillText(s.boss.phaseName, L.x + L.width - 180, L.y + 3);
      else {
        /* 窄屏血条放不下「血量 + 阶段名」两段字:固定偏移会叠在血量数字上,阶段名挪到名字那一行靠右。 */
        ctx.textAlign = 'right';
        ctx.fillText(s.boss.phaseName, box.x + box.w - pad, box.y + 4);
      }
    }
    ctx.restore();
  }

  private drawNotes(s: UiDrawState, a: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = FONT;
    ctx.textBaseline = 'top';
    if (s.telegraphNote) {
      const w = 420;
      const box: PanelRect = { x: (this.w - w) / 2, y: this.h - 74, w, h: 26 };
      /* `rectVisible` 修前零读者:完全落在视口外的提示条没必要画(小屏/超宽屏时
         它是真的会跑出去) —— 这里用它做一次显式跳过,而不是先 fill 再被裁掉。 */
      if (rectVisible(box, this.w, this.h)) {
        ctx.fillStyle = dangerColor(0.85);
        roundRect(ctx, box, 6);
        ctx.fill();

        ctx.fillStyle = '#22110f';
        ctx.fillText(s.telegraphNote, box.x + 10, box.y + 6);
      }
    }
    if (s.blueprintNote) {
      /* ★ 第六轮审计 P3:`panel_layout.layoutBlueprintHud` 修前零读者 —— 绘制层
         自己写死 `{x:(w-300)/2, y:h-108, w:300, h:24}`。现在位置来自那个纯函数
         (它已被测试覆盖,且会随视口给出一致的 `visible` 判定)。 */
      const bp = layoutBlueprintHud(this.w, this.h, true);
      if (bp.visible && rectVisible(bp.hint, this.w, this.h)) {
        ctx.fillStyle = 'rgba(140,190,255,.85)';
        roundRect(ctx, bp.hint, 6);
        ctx.fill();
        ctx.fillStyle = '#0d1626';
        ctx.fillText(s.blueprintNote, bp.hint.x + 10, bp.hint.y + 5);
      }
    }
    /* ── ★ 第六轮审计 P1:派对 / 比分 ──
       四个 `meta` 字段此前零读者;现在只要在派对里就有这一行(模式列表开着时让位,免得盖住可点的档位)。 */
    if (s.party.active && s.panel !== 'PARTY') {
      const w = 420;
      const box: PanelRect = { x: (this.w - w) / 2, y: this.h - 140, w, h: 26 };
      if (rectVisible(box, this.w, this.h)) {
        ctx.fillStyle = 'rgba(255,220,140,.9)';
        roundRect(ctx, box, 6);
        ctx.fill();
        ctx.fillStyle = '#221b0d';
        ctx.fillText(s.party.text, box.x + 10, box.y + 6);
      }
    }
    /* ── ★ 第六轮审计 P3:背包 tooltip ──
       `UiOverlay.tooltipFor()` 修前**零读者** ⇒ 悬停到格子上永远看不到物品说明。
       现在悬停格有 tooltip(文本仍由 `inventory.slotTooltip` 给出,本层只画)。 */
    if (s.view.owned === undefined && s.hoverSlot >= 0 && (s.panel === 'INVENTORY' || s.panel === 'RECIPE_TREE')) {
      const text = this.tooltipFor(s.view.page * INVENTORY_PAGE_SLOTS + s.hoverSlot, s.view);
      const L = this.invLayout;
      if (text !== '') {
        const r = slotRect(L, s.hoverSlot);
        ctx.font = FONT;
        const w = Math.min(320, Math.max(120, ctx.measureText(text).width + 16));
        const box: PanelRect = { x: Math.min(this.w - w - 8, r.x + r.w + 8), y: Math.max(8, r.y - 6), w, h: 22 };
        if (rectVisible(box, this.w, this.h)) {
          ctx.fillStyle = rgbaOf(A11Y_BG, 0.96);
          roundRect(ctx, box, 5);
          ctx.fill();
          ctx.strokeStyle = C.cellEdge;
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = C.title;
          ctx.fillText(text, box.x + 8, box.y + 5);
        }
      }
    }
    /* ── ★ WS-FND-151:急行开工条件清单(三项,三态)──
       世界侧自动开工(食堂 + 三工位 + 站格),客户端只**如实报**这三条:
       `✓` 已知满足 / `✗` 已知不满足 / `?` **拿不到权威值**。
       未知单独计数,不并进"没满足" —— 假装 0 会让玩家反复拆了重建。 */
    /* 急行清单与键位条属于诊断面板:浏览器里默认收起(`main.ts` 写 `__debugHud`),
       非浏览器环境没有这个开关 ⇒ 照常画。 */
    const debugHud = (globalThis as { __debugHud?: boolean }).__debugHud !== false;
    if (debugHud && s.rush.total > 0) {
      const w = 380;
      const h = 22 + s.rush.total * 15 + (s.rush.note === '' ? 0 : 14);
      const box: PanelRect = { x: 16, y: this.h - h - 44, w, h };
      if (rectVisible(box, this.w, this.h)) {
        ctx.fillStyle = rgbaOf(A11Y_BG, CANVAS_PANEL_FILL_ALPHA);
        roundRect(ctx, box, 6);
        ctx.fill();
        ctx.strokeStyle = C.cellEdge;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.font = FONT;
        ctx.fillStyle = C.title;
        ctx.fillText(s.rush.text, box.x + 8, box.y + 5);
        let y = box.y + 22;
        for (const r of s.rush.rows) {
          ctx.font = FONT;
          ctx.fillStyle = r.state === 'met' ? C.ok : (r.state === 'unmet' ? C.bad : C.dim);
          ctx.fillText(r.text, box.x + 8, y);
          y += 15;
        }
        if (s.rush.note !== '') {
          ctx.fillStyle = C.dim;
          ctx.fillText(s.rush.note, box.x + 8, y);
        }
      }
    }
    /* 组合键提示条 */
    ctx.fillStyle = C.dim;
    ctx.font = FONT;
    if (debugHud) ctx.fillText(s.keysHint, 16, this.h - 22);
    ctx.restore();
  }

  /* ────────────────────── 命中测试 ────────────────────── */

  /**
   * 指针命中测试。
   *
   * **只对当前打开的面板做命中**,避免「面板已关但仍吃点击」。
   * 背包用 `lastInvLayout`(绘制时存的同一份布局)而不是重算 —— 两处各算一次
   * 会在视口变化时产生「看起来在这、点上去在那」的错位。
   */
  hit(
    s: {
      panel: UiPanel;
      view: InventoryView;
      easel: PixelEasel;
      /* ★ WS-FND-151:模式面板的命中要用它的行数(行矩形来自 `layoutPartyPanel`) */
      partyPanel: PartyPanelView;
    },
    px: number,
    py: number,
  ): PanelUiHit {
    /* ★ WS-FND-166:判定在 `ui/panel_hit.ts`(纯逻辑、node 里可断言)⇒ 这里只是薄转发。
       布局用**绘制同一份**:背包取 `lastInvLayout ?? this.inv`,`pitch` 取 resize 时
       算好的那一份 ⇒ 「画在哪」与「点在哪」不可能分叉。 */
    const args: UiHitArgs = {
      panel: s.panel,
      view: s.view,
      easel: s.easel,
      partyPanel: s.partyPanel,
    };
    const layouts: UiHitLayouts = { inv: this.lastInvLayout ?? this.inv, pitch: this.pitch };
    return hitUiPanel(args, layouts, inventoryTabCategories(), this.w, this.h, px, py);
  }

  /** 某格位的 tooltip 文本(直接来自 inventory,不在这里拼字符串) */
  tooltipFor(slot: number, view: InventoryView): string {
    const i = slot - view.page * INVENTORY_PAGE_SLOTS;
    const sl = view.slots[i];
    if (!sl || !sl.visible) return '';
    return slotTooltip(sl.item.id);
  }

  dispose(): void {
    this.setPaintedPanelSink(null);
    this.canvas.remove();
  }
}

/** 32 色调色盘的 RGB 表 —— 从 `pixel_easel` 的权威色表算一次,避免每帧转 32 次 */
const PALETTE_RGB: readonly { r: number; g: number; b: number }[] = Array.from(
  { length: PALETTE_SIZE },
  (_, i) => paletteColor(i),
);

/** 掩码里 1 的个数(音高砖已选档数) */
function popcount(mask: number): number {
  let n = 0;
  let m = mask >>> 0;
  while (m !== 0) {
    m &= m - 1;
    n += 1;
  }
  return n;
}

export type { RecipeNode, PitchInfo };

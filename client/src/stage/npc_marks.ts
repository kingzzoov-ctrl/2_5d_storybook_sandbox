/**
 * NPC 头顶任务标识:该显示哪一种、每一种长什么样。
 *
 * 为什么拆成「选择」与「贴图」两个纯函数:选择只取决于任务事实(可交付 / 可接 / 动态悬赏 / 高阶锁定),
 * 贴图是程序化生成的 32×32 小图(不新增位图文件、逐字节确定),node 下都能直接断言;
 * three 侧(three/boot.ts)只负责把贴图包成 CanvasTexture 挂在 NPC 立牌头顶。
 * 蓝色卷轴与灰金锁目前只有枚举与占位纹理:对应的任务数据由主代理下一波接入,
 * 这里先把视觉语言钉死,接数据时只需要填 `NpcQuestFacts`。
 */

/** 贴图边长(像素)。32×32 在屏上约 17px 见方,足够认出形状,整张只有 4KB。 */
export const NPC_MARK_TEX_SIZE = 32;

export const NpcMark = {
  NONE: 'NONE',
  /** 黄色感叹号:固定主线剧情可接。 */
  EXCLAIM: 'EXCLAIM',
  /** 黄色问号:任务可交付。 */
  QUESTION: 'QUESTION',
  /** 蓝色卷轴:NPC 自主发布、玩家当前等级可接的动态悬赏。 */
  SCROLL: 'SCROLL',
  /** 灰金色锁:高阶传奇悬赏,可见但需要更高等级。 */
  LOCK: 'LOCK',
} as const;
export type NpcMark = (typeof NpcMark)[keyof typeof NpcMark];

/** 决定头顶标识的任务事实;调用方负责把各自的任务数据折成这四个布尔。 */
export interface NpcQuestFacts {
  canTurnIn: boolean;
  canAccept: boolean;
  hasBounty: boolean;
  hasLockedBounty: boolean;
}

/**
 * 优先级:可交付 > 可接 > 动态悬赏 > 高阶锁定 > 无。
 * 「可交付」排第一:玩家手里已经有成果的任务比一个新任务更值得先看见。
 */
export function pickNpcMark(f: NpcQuestFacts): NpcMark {
  if (f.canTurnIn) return NpcMark.QUESTION;
  if (f.canAccept) return NpcMark.EXCLAIM;
  if (f.hasBounty) return NpcMark.SCROLL;
  if (f.hasLockedBounty) return NpcMark.LOCK;
  return NpcMark.NONE;
}

/* ═════════════════════ 程序化贴图 ═════════════════════ */

type Rgb = readonly [number, number, number];
type Pred = (x: number, y: number) => boolean;

/** 深暖褐描边:压在任何地形与天色上都读得出轮廓。 */
const OUTLINE: Rgb = [40, 28, 22];
const YELLOW: Rgb = [255, 196, 36];
const YELLOW_LIGHT: Rgb = [255, 226, 84];
const YELLOW_DARK: Rgb = [226, 160, 24];
const BLUE: Rgb = [92, 152, 238];
const BLUE_DEEP: Rgb = [52, 102, 204];
const BLUE_LINE: Rgb = [60, 112, 214];
const GRAY: Rgb = [156, 156, 164];
const GRAY_LIGHT: Rgb = [198, 198, 206];
const GRAY_DARK: Rgb = [112, 112, 122];

interface MarkCanvas {
  px: Uint8Array;
  /** 1 = 已被填充色覆盖;描边只从它外扩一圈。 */
  mask: Uint8Array;
}

/* 形状一律用「像素中心点是否落在图形里」判定,只用加减乘比较,不调用 atan2 / hypot:
   不同引擎的超越函数末位可能不同,会让边界像素在设备间翻转;纯四则运算是 IEEE 精确的。 */
function disc(cx: number, cy: number, r: number): Pred {
  const r2 = r * r;
  return (x, y) => (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r2;
}

function box(x0: number, y0: number, x1: number, y1: number): Pred {
  return (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

/** 圆角矩形:到「内缩 r 的矩形」的最近点距离不超过 r。 */
function roundBox(x0: number, y0: number, x1: number, y1: number, r: number): Pred {
  const r2 = r * r;
  return (x, y) => {
    const nx = Math.min(Math.max(x, x0 + r), x1 - r);
    const ny = Math.min(Math.max(y, y0 + r), y1 - r);
    return (x - nx) * (x - nx) + (y - ny) * (y - ny) <= r2;
  };
}

function union(...ps: Pred[]): Pred {
  return (x, y) => ps.some((p) => p(x, y));
}

/**
 * 涂色。`onlyInside` 为真时只改已有填充色的像素:高光、阴影、纹路用它,
 * 才不会溢出到主体轮廓之外。
 */
function paint(c: MarkCanvas, pred: Pred, rgb: Rgb, onlyInside = false): void {
  const n = NPC_MARK_TEX_SIZE;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (onlyInside && c.mask[i] === 0) continue;
      if (!pred(x + 0.5, y + 0.5)) continue;
      c.mask[i] = 1;
      c.px[i * 4] = rgb[0];
      c.px[i * 4 + 1] = rgb[1];
      c.px[i * 4 + 2] = rgb[2];
      c.px[i * 4 + 3] = 255;
    }
  }
}

/** 给所有填充像素外扩一圈(8 邻域)深色描边;读的是涂完之后的快照,描边不会继续外长。 */
function outline(c: MarkCanvas): void {
  const n = NPC_MARK_TEX_SIZE;
  const snap = c.mask.slice();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (snap[i] !== 0) continue;
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
          if (snap[ny * n + nx] !== 0) { near = true; break; }
        }
      }
      if (!near) continue;
      c.px[i * 4] = OUTLINE[0];
      c.px[i * 4 + 1] = OUTLINE[1];
      c.px[i * 4 + 2] = OUTLINE[2];
      c.px[i * 4 + 3] = 255;
    }
  }
}

function drawExclaim(c: MarkCanvas): void {
  /* 竖条上宽下窄(上沿半宽 4、下沿半宽 2.25),比等宽的方条更像手绘的叹号 */
  const bar: Pred = (x, y) => y >= 3 && y <= 19.5 && Math.abs(x - 16) <= 4 - (1.75 * (y - 3)) / 16.5;
  const dot = disc(16, 24.5, 3.2);
  paint(c, union(bar, dot), YELLOW);
  paint(c, box(12.5, 3, 14.6, 17), YELLOW_LIGHT, true);
  paint(c, box(18.2, 3, 20, 19.5), YELLOW_DARK, true);
  paint(c, disc(15, 23.5, 1.1), YELLOW_LIGHT, true);
}

function drawQuestion(c: MarkCanvas): void {
  /* 问号的钩:圆环去掉左下象限(dx<0 且 dy>0),左端在圆心高度被平切,
     钩尾落在中线上,再接一根竖杆与一个点。去象限不用 atan2,见上方说明。 */
  const hook: Pred = (x, y) => {
    const dx = x - 16;
    const dy = y - 10.5;
    if (dx < 0 && dy > 0) return false;
    const d2 = dx * dx + dy * dy;
    return d2 <= 8.2 * 8.2 && d2 >= 4.2 * 4.2;
  };
  paint(c, union(hook, box(14, 14.5, 18, 20), disc(16, 25.5, 2.8)), YELLOW);
  paint(c, (x, y) => x + y < 21, YELLOW_LIGHT, true);
  paint(c, (x, y) => x + y > 36 && y < 21, YELLOW_DARK, true);
  paint(c, disc(15, 24.7, 1), YELLOW_LIGHT, true);
}

function drawScroll(c: MarkCanvas): void {
  /* 一张纸夹在上下两根卷轴之间:卷轴是两端圆头的长条(stadium) */
  const roll = (yc: number): Pred => union(box(9.4, yc - 2.4, 22.6, yc + 2.4), disc(9.4, yc, 2.4), disc(22.6, yc, 2.4));
  paint(c, box(10, 8, 22, 24), BLUE);
  paint(c, union(roll(7.5), roll(24.5)), BLUE_DEEP);
  paint(c, union(box(10.5, 6, 21.5, 7), box(10.5, 23, 21.5, 24)), BLUE, true);
  for (const y0 of [11, 14.5, 18]) paint(c, box(12.5, y0, 19.5, y0 + 1), BLUE_LINE, true);
}

function drawLock(c: MarkCanvas): void {
  /* 锁梁:半圆环 + 两条伸进锁身的腿(金);锁身灰色圆角方块,正中一块金色锁孔盘 */
  const arch: Pred = (x, y) => {
    const dx = x - 16;
    const dy = y - 11;
    if (dy > 0) return false;
    const d2 = dx * dx + dy * dy;
    return d2 <= 36 && d2 >= 9;
  };
  paint(c, union(arch, box(10, 11, 13, 16), box(19, 11, 22, 16)), YELLOW);
  paint(c, box(10, 6, 12, 15), YELLOW_LIGHT, true);
  paint(c, box(20, 11, 22, 15), YELLOW_DARK, true);
  paint(c, roundBox(8, 14, 24, 27, 2.5), GRAY);
  paint(c, box(9.5, 16, 11.6, 25.5), GRAY_LIGHT, true);
  paint(c, box(21, 16, 22.6, 25.5), GRAY_DARK, true);
  paint(c, disc(16, 20, 3.6), YELLOW, true);
  paint(c, union(disc(16, 19.4, 1.8), box(15, 19.4, 17, 23.2)), OUTLINE, true);
}

/**
 * 某个标识的 RGBA 像素(32×32,每次调用返回新缓冲)。NONE 为全透明。
 * 带深色描边,最外一圈保证透明:贴图被线性采样、缩放时不会把边缘渗到相邻像素。
 */
export function markRgba(mark: NpcMark): Uint8Array {
  const n = NPC_MARK_TEX_SIZE;
  const c: MarkCanvas = { px: new Uint8Array(n * n * 4), mask: new Uint8Array(n * n) };
  switch (mark) {
    case NpcMark.EXCLAIM: drawExclaim(c); break;
    case NpcMark.QUESTION: drawQuestion(c); break;
    case NpcMark.SCROLL: drawScroll(c); break;
    case NpcMark.LOCK: drawLock(c); break;
    default: return c.px;
  }
  outline(c);
  return c.px;
}

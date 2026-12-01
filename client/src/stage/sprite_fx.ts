/**
 * 立牌表现层的纯曲线与小状态机:行走弹性摇摆、受击闪白、脚底接触阴影尺寸与阴影贴图。
 *
 * 为什么抽成纯函数:这些量只取决于「走过的距离 / 距命中的毫秒数 / 立牌尺寸」,与 three、时钟都无关,
 * node 下就能直接断言;渲染侧(three/boot.ts)只负责把结果写到立牌的 scale / rotation / 位置上。
 * 相位按走过的**距离**推进,不按帧、也不按墙钟:60Hz 与 30Hz 的手机走同样的路,摆同样的圈数;
 * 站住不动时相位冻结,不会在原地抖。内核不读 Date.now(),时间一律由调用方注入。
 */

const TAU = Math.PI * 2;

/** 一个完整步幅(左右脚各一步)走过的格数:相位走满 2π 即一个步幅。 */
export const STRIDE_CELLS = 2.4;
/** 弹起高度上限(格)。一格约 24 屏幕像素,0.1 格 ≈ 2px:看得出在蹦,又不会像在飘。 */
export const BOB_MAX_CELLS = 0.1;
/** 左右摇摆角上限(弧度,约 ±4.6°)。 */
export const SWAY_MAX_RAD = 0.08;
/** 落地压扁 / 腾空拉长的幅度上限(比例)。 */
export const SQUASH_MAX = 0.07;
/** 地面速度达到它(格/秒)时姿态幅度封顶。 */
export const WALK_FULL_SPEED = 3;
/** 低于它(格/秒)视为站着:预测校正与插值的微小抖动不该让立牌跟着晃。 */
export const WALK_MIN_SPEED = 0.08;
/** 受击闪白的持续时间(毫秒)。 */
export const HIT_FLASH_MS = 160;
/** 接触阴影的整体不透明度(半透明,才看得见脚下的地)。 */
export const SHADOW_ALPHA = 0.34;
/** 阴影半径 = 立牌世界尺寸 × 该系数,再夹到 [MIN, MAX](格)。 */
const SHADOW_RADIUS_PER_SIZE = 0.32;
const SHADOW_MIN_RADIUS = 0.15;
const SHADOW_MAX_RADIUS = 0.9;
/** 尺寸非法时的兜底半径,相当于一个 1.25 格宽的立牌。 */
const SHADOW_FALLBACK_RADIUS = 0.4;
/**
 * Boss 脚底阴影的半径上限(格)。小怪那条的上限 `SHADOW_MAX_RADIUS`(0.9)是按 ≤ 2.8 格宽的立牌定的:
 * Boss 立牌约 5.5 格宽,走那条路会被夹成 0.9(直径 1.8 格,只有立牌宽的三分之一),像脚下一个小点。
 * 取舍:系数不变(半径 = 宽 × 0.32 ⇒ 直径约占立牌宽的 64%,与小怪同一视觉比例),只抬封顶;
 * 2.4 格要 7.5 格宽的立牌才会顶到,现有 Boss 由宽度决定、不被截断,再大的立牌也不让影子盖住半个屏幕。
 */
export const BOSS_SHADOW_MAX_RADIUS = 2.4;
/**
 * Boss 弹跳的放大倍数 = Boss 立牌宽 / 小怪立牌宽(3.5 / 2.0)。
 * 取舍:`BOB_MAX_CELLS`(0.1 格)是绝对高度,对 2 格宽的小怪是 ≈ 2px 的蹦,对 5.5 格宽的 Boss 只有零点几个像素、看不出来;
 * 按宽度等比放大,弹高占立牌宽的比例才与小怪一致(判据钉着这个比例,改了 Boss 立牌倍数它会红)。
 * 摇摆角与压扁拉长本来就是比例量,不用放大。
 */
export const BOSS_BOB_SCALE = 1.75;
/** 阴影贴图边长(像素):软边圆盘,32×32 足够,整张只有 4KB。 */
export const SHADOW_TEX_SIZE = 32;

/** 一帧的行走姿态。 */
export interface WalkPose {
  /** 整体抬起的高度(格,≥0):落地瞬间为 0。 */
  bob: number;
  /** 绕立牌中心的左右摇摆角(弧度)。 */
  sway: number;
  /** 横向缩放:与 sy 互为倒数,面积守恒。 */
  sx: number;
  /** 纵向缩放:落地压扁(<1)、腾空拉长(>1)。 */
  sy: number;
}

/** 速度 → 姿态幅度 [0,1]:低速不动,高速封顶,中间用平滑曲线过渡。 */
export function walkAmplitude(speed: number): number {
  if (!(speed > WALK_MIN_SPEED)) return 0;
  const s = (speed - WALK_MIN_SPEED) / (WALK_FULL_SPEED - WALK_MIN_SPEED);
  if (s >= 1) return 1;
  return s * s * (3 - 2 * s);
}

/**
 * 把姿态写进调用方给的槽里(热路径:每帧几十个实体,不为它们逐个分配对象,
 * 与 `planEntitySpritesInto` 同一个思路)。
 */
export function walkPoseInto(out: WalkPose, phase: number, speed: number): WalkPose {
  const k = walkAmplitude(speed);
  if (k === 0 || !Number.isFinite(phase)) {
    out.bob = 0;
    out.sway = 0;
    out.sx = 1;
    out.sy = 1;
    return out;
  }
  /* 每个步幅两次落脚:弹跳取 |sin|(落脚瞬间为 0),摇摆取 sin(左右各一次);
     落脚时压扁、腾空到顶时拉长,cos(2φ) 与 |sin φ| 同频反相。 */
  out.bob = BOB_MAX_CELLS * k * Math.abs(Math.sin(phase));
  out.sway = SWAY_MAX_RAD * k * Math.sin(phase);
  const sy = 1 - SQUASH_MAX * k * Math.cos(2 * phase);
  out.sy = sy;
  out.sx = 1 / sy;
  return out;
}

/** 无分配版之外的便利封装(判据与低频调用用)。 */
export function walkPose(phase: number, speed: number): WalkPose {
  return walkPoseInto({ bob: 0, sway: 0, sx: 1, sy: 1 }, phase, speed);
}

/**
 * 相位只跟走过的距离走(格,取绝对值:倒着走也是在迈步),结果回绕在 [0, 2π)。
 * 距离是坏数(NaN / ±Infinity)时原样返回,不让一个坏帧把相位毒成 NaN。
 */
export function advanceWalkPhase(phase: number, distanceCells: number): number {
  const base = Number.isFinite(phase) ? phase : 0;
  if (!Number.isFinite(distanceCells) || distanceCells === 0) return base;
  const next = (base + (Math.abs(distanceCells) * TAU) / STRIDE_CELLS) % TAU;
  return next < 0 ? next + TAU : next;
}

/** 受击闪白强度 [0,1]:命中瞬间 1,按平方曲线收到 HIT_FLASH_MS 时熄灭;坏数不闪。 */
export function hitFlash(elapsedMs: number): number {
  if (!(elapsedMs >= 0) || elapsedMs >= HIT_FLASH_MS) return 0;
  const k = 1 - elapsedMs / HIT_FLASH_MS;
  return k * k;
}

/** 半径 = 立牌世界尺寸 × 系数,夹到 [MIN, maxRadius],坏数给兜底。小怪与 Boss 共用这一处,只有上限不同。 */
function shadowRadiusOf(spriteWorldSize: number, maxRadius: number): number {
  if (!Number.isFinite(spriteWorldSize) || spriteWorldSize <= 0) return SHADOW_FALLBACK_RADIUS;
  const r = spriteWorldSize * SHADOW_RADIUS_PER_SIZE;
  if (r < SHADOW_MIN_RADIUS) return SHADOW_MIN_RADIUS;
  if (r > maxRadius) return maxRadius;
  return r;
}

/** 接触阴影半径(格):随立牌尺寸单调增长,夹在合理区间,坏数给兜底。 */
export function contactShadowRadius(spriteWorldSize: number): number {
  return shadowRadiusOf(spriteWorldSize, SHADOW_MAX_RADIUS);
}

/**
 * Boss 的脚底阴影半径(格):系数与兜底同小怪,只抬上限(`BOSS_SHADOW_MAX_RADIUS`)。
 * 宽度 ≤ 2.8 格(小怪量级)时与 `contactShadowRadius` 逐点相等,不改既有观感。
 */
export function bossShadowRadius(spriteWorldSize: number): number {
  return shadowRadiusOf(spriteWorldSize, BOSS_SHADOW_MAX_RADIUS);
}

/**
 * Boss 的弹跳高度(格):把特效层叠进 z 的弹高(`BOB_MAX_CELLS` 封顶)按 `BOSS_BOB_SCALE` 放大。
 * 坏数 / 非正 ⇒ 0:无穷不该让 Boss 飞起来,所以不取封顶值而取 0。
 */
export function bossLiftOf(liftCells: number): number {
  if (!Number.isFinite(liftCells) || liftCells <= 0) return 0;
  return Math.min(liftCells, BOB_MAX_CELLS) * BOSS_BOB_SCALE;
}

/**
 * 阴影贴图:暖紫黑的软边圆盘,圆心不透明、圆周透明。整体半透明由材质的 opacity
 * (SHADOW_ALPHA)负责,贴图本身只管形状。程序化生成 ⇒ 不新增位图文件、逐字节确定。
 */
export function shadowRgba(): Uint8Array {
  const n = SHADOW_TEX_SIZE;
  const px = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = ((x + 0.5) / n) * 2 - 1;
      const dy = ((y + 0.5) / n) * 2 - 1;
      const t = 1 - (dx * dx + dy * dy);
      const o = (y * n + x) * 4;
      px[o] = 28;
      px[o + 1] = 18;
      px[o + 2] = 40;
      px[o + 3] = t <= 0 ? 0 : Math.round(255 * t * t * (3 - 2 * t));
    }
  }
  return px;
}

/** 单个实体的步态跟踪:上一次位置、相位、平滑后的地面速度。 */
export interface WalkTrack {
  x: number;
  y: number;
  /** 步态相位 [0, 2π)。 */
  phase: number;
  /** 平滑后的地面速度(格/秒)。 */
  speed: number;
  seeded: boolean;
}

/** 一帧挪动超过它(格)按传送 / 重生 / 大追帧处理:不算「走过」,免得相位被甩一大圈。 */
export const WALK_TELEPORT_CELLS = 4;
/** 速度低通的时间常数(秒):起步与收步各有约 0.1 秒的缓动,而不是方波。 */
export const WALK_SPEED_SMOOTH_SEC = 0.08;

export function makeWalkTrack(): WalkTrack {
  return { x: 0, y: 0, phase: 0, speed: 0, seeded: false };
}

/** 用本帧位置与帧间隔推进步态跟踪;位置是坏数时整帧忽略。 */
export function stepWalkTrack(t: WalkTrack, x: number, y: number, dtSec: number): WalkTrack {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return t;
  if (!t.seeded) {
    t.x = x;
    t.y = y;
    t.speed = 0;
    t.seeded = true;
    return t;
  }
  const d = Math.hypot(x - t.x, y - t.y);
  t.x = x;
  t.y = y;
  if (d > WALK_TELEPORT_CELLS) {
    t.speed = 0;
    return t;
  }
  if (!(dtSec > 0)) return t;
  t.phase = advanceWalkPhase(t.phase, d);
  t.speed += (d / dtSec - t.speed) * (1 - Math.exp(-dtSec / WALK_SPEED_SMOOTH_SEC));
  return t;
}

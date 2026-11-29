/**
 * 昼夜色温:世界钟点 → 光照 / 天色 / 雾 / 立牌色调(纯函数,node 下可直接断言)。
 *
 * 为什么是三套调色板再混合,而不是逐钟点的关键帧表:
 *   - 白天(暖金)与黑夜(靛蓝)之间的过渡只由一个平滑的「夜因子」决定,
 *     黄昏 / 黎明的琥珀只是叠在上面的一层**色偏**,所以一天里没有任何一个钟点会「啪」地跳一下;
 *   - 光的**强度**只跟夜因子走、色偏不改强度 ⇒ 天黑的过程里总亮度单调下降、天亮的过程里单调上升
 *     (若让琥珀自带一份强度,黎明会先暗一下再亮,那是肉眼可见的瑕疵)。
 * 夜的界线与服务端同一口径(`server/src/wiring/components.ts` 的 `NIGHT_WINDOW`:19:00–06:00),
 * 它们落在黄昏 / 黎明的过渡中段,而不是过渡的终点。
 *
 * 服务端目前**没有**把昼夜时钟下行给客户端,所以 `hourFromLocalClock` 是本地占位钟:
 * 一天长度与服务端 `WORLD_DAY_SEC` 同值,但相位与服务端**不同步**。等服务端下行钟点后,
 * 调用方改喂真钟点即可,本文件不用动。内核不读 Date.now(),时间由调用方注入。
 */

/** 与服务端 `WorldSim.WORLD_DAY_SEC` 同值(一整天 20 分钟);有判据盯着两边相等。 */
export const LOCAL_DAY_SEC = 1200;
/** 占位钟的起点钟点:早晨,进页面时先看到白天的样子。 */
export const LOCAL_CLOCK_START_HOUR = 9;

export type Rgb = [number, number, number];

/** 一帧的光照读数。颜色分量都在 [0,1];强度 ≥ 0;雾距是「相对焦点的格数」。 */
export interface DayNightLook {
  /** 天色(场景背景与雾色)。 */
  sky: Rgb;
  key: Rgb;
  keyIntensity: number;
  fill: Rgb;
  fillIntensity: number;
  ambient: Rgb;
  ambientIntensity: number;
  /** 不受光的立牌与地形用的乘色:白天恒为白,黄昏染琥珀,夜里染靛蓝并压暗。 */
  spriteTint: Rgb;
  /** 夜因子 [0,1]:0 = 白天,1 = 深夜。 */
  night: number;
  /** 雾起点(格,自相机焦点沿视线向后量)。 */
  fogNear: number;
  fogFar: number;
}

interface Palette {
  sky: Rgb;
  key: Rgb;
  fill: Rgb;
  ambient: Rgb;
  tint: Rgb;
  fogNear: number;
  fogFar: number;
}

/* 白天的灯光沿用改动前的写死值(0xfff3dc / 0x93b8ff / 白),白天的画面因此不变。 */
const DAY: Palette = {
  sky: [0.74, 0.86, 0.93],
  key: [1.0, 0.953, 0.863],
  fill: [0.576, 0.722, 1.0],
  ambient: [1.0, 1.0, 1.0],
  tint: [1.0, 1.0, 1.0],
  /* 白天的雾推到屏幕之外:手机竖屏最远只到焦点后 ~25 格,桌面 1× 缩放也只到 ~48 格(雾 36 格起、边缘几乎看不出),
     不改变白天的清晰度 */
  fogNear: 36,
  fogFar: 100,
};
const NIGHT: Palette = {
  sky: [0.07, 0.10, 0.17],
  key: [0.45, 0.55, 1.0],
  fill: [0.35, 0.42, 0.80],
  ambient: [0.45, 0.50, 0.90],
  tint: [0.42, 0.50, 0.85],
  fogNear: 10,
  fogFar: 44,
};
const TWILIGHT: Palette = {
  sky: [0.93, 0.62, 0.45],
  key: [1.0, 0.62, 0.30],
  fill: [0.55, 0.45, 0.75],
  ambient: [0.90, 0.72, 0.70],
  tint: [1.0, 0.78, 0.55],
  fogNear: 18,
  fogFar: 62,
};

/** 白天三盏灯的强度与夜里的强度;中间只按夜因子线性混合。 */
const DAY_KEY_I = 2.0;
const DAY_FILL_I = 0.85;
const DAY_AMBIENT_I = 0.35;
const NIGHT_KEY_I = 0.55;
const NIGHT_FILL_I = 0.35;
const NIGHT_AMBIENT_I = 0.30;

/** 一天里的几个转折点(钟点)。 */
const DUSK_START = 16;
const DUSK_END = 21;
const DAWN_START = 4;
const DAWN_END = 8;
/** 琥珀色偏的中心与半宽(钟点):黄昏偏晚一点,黎明在 6 点。 */
const DUSK_GLOW_CENTER = 18.5;
const DUSK_GLOW_HALF = 2.6;
const DAWN_GLOW_CENTER = 6;
const DAWN_GLOW_HALF = 2;

/** 钟点归一进 [0,24);坏数落回正午,不让一个坏读数把整屏染成 NaN。 */
function wrapHour(hour: number): number {
  if (!Number.isFinite(hour)) return 12;
  const m = hour % 24;
  return m < 0 ? m + 24 : m;
}

function smooth(a: number, b: number, x: number): number {
  if (x <= a) return 0;
  if (x >= b) return 1;
  const t = (x - a) / (b - a);
  return t * t * (3 - 2 * t);
}

/** 夜因子:白天 0、深夜 1;黄昏 16→21 渐入,黎明 4→8 渐出。 */
export function nightFactor(hour: number): number {
  const h = wrapHour(hour);
  if (h >= DUSK_END || h <= DAWN_START) return 1;
  if (h < DAWN_END) return 1 - smooth(DAWN_START, DAWN_END, h);
  if (h < DUSK_START) return 0;
  return smooth(DUSK_START, DUSK_END, h);
}

/** 琥珀色偏的权重 [0,1]:黄昏与黎明各一个钟形,中心为 1、边缘为 0。 */
export function twilightWeight(hour: number): number {
  const h = wrapHour(hour);
  const dusk = 1 - smooth(0, 1, Math.abs(h - DUSK_GLOW_CENTER) / DUSK_GLOW_HALF);
  const dawn = 1 - smooth(0, 1, Math.abs(h - DAWN_GLOW_CENTER) / DAWN_GLOW_HALF);
  return dusk > dawn ? dusk : dawn;
}

function blend3(out: Rgb, d: Rgb, n: Rgb, t: Rgb, nf: number, w: number): void {
  for (let i = 0; i < 3; i++) {
    const base = d[i] + (n[i] - d[i]) * nf;
    out[i] = base + (t[i] - base) * w;
  }
}

/** 一份可被反复复写的空读数(每帧复用,不为它每帧分配对象)。 */
export function makeDayNightLook(): DayNightLook {
  return {
    sky: [0, 0, 0], key: [0, 0, 0], keyIntensity: 0, fill: [0, 0, 0], fillIntensity: 0,
    ambient: [0, 0, 0], ambientIntensity: 0, spriteTint: [0, 0, 0], night: 0, fogNear: 0, fogFar: 1,
  };
}

/** 把 `hour` 点的光照读数写进 `out`(热路径版,无分配)。 */
export function dayNightLookInto(out: DayNightLook, hour: number): DayNightLook {
  const h = wrapHour(hour);
  const nf = nightFactor(h);
  const w = twilightWeight(h);
  blend3(out.sky, DAY.sky, NIGHT.sky, TWILIGHT.sky, nf, w);
  blend3(out.key, DAY.key, NIGHT.key, TWILIGHT.key, nf, w);
  blend3(out.fill, DAY.fill, NIGHT.fill, TWILIGHT.fill, nf, w);
  blend3(out.ambient, DAY.ambient, NIGHT.ambient, TWILIGHT.ambient, nf, w);
  blend3(out.spriteTint, DAY.tint, NIGHT.tint, TWILIGHT.tint, nf, w);
  out.keyIntensity = DAY_KEY_I + (NIGHT_KEY_I - DAY_KEY_I) * nf;
  out.fillIntensity = DAY_FILL_I + (NIGHT_FILL_I - DAY_FILL_I) * nf;
  out.ambientIntensity = DAY_AMBIENT_I + (NIGHT_AMBIENT_I - DAY_AMBIENT_I) * nf;
  out.night = nf;
  const nearBase = DAY.fogNear + (NIGHT.fogNear - DAY.fogNear) * nf;
  const farBase = DAY.fogFar + (NIGHT.fogFar - DAY.fogFar) * nf;
  out.fogNear = nearBase + (TWILIGHT.fogNear - nearBase) * w;
  out.fogFar = farBase + (TWILIGHT.fogFar - farBase) * w;
  return out;
}

/** 低频 / 判据用的便利封装。 */
export function dayNightLook(hour: number): DayNightLook {
  return dayNightLookInto(makeDayNightLook(), hour);
}

/**
 * 本地占位钟:自页面启动起过去多少毫秒 → 钟点 [0,24)。
 * 坏数回到起点钟点;负数也归一进 [0,24)。
 */
export function hourFromLocalClock(elapsedMs: number): number {
  if (!Number.isFinite(elapsedMs)) return LOCAL_CLOCK_START_HOUR;
  return wrapHour(LOCAL_CLOCK_START_HOUR + (elapsedMs / 1000 / LOCAL_DAY_SEC) * 24);
}

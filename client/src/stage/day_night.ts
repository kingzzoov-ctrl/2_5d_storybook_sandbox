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
 * 钟点有两个来源(WS-FND-254):服务端把世界钟(`WorldSim.hourOfDay`)用 `{t:'clock', hour}` 下行,
 * 客户端用下面的 `serverClockPush` / `serverClockAt` 在帧间外推并平滑,这才是与服务端「夜」同步的真钟点;
 * 从没收到过服务端钟(旧服务端 / 刚进页面还没握手完)时才退回 `hourFromLocalClock` 这个本地占位钟:
 * 一天长度与服务端 `WORLD_DAY_SEC` 同值,但相位与服务端**不同步**。取舍顺序见 `pickDayHour`。
 * 内核不读 Date.now(),时间由调用方注入。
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

/* ═════════════ ★ WS-FND-254:服务端钟(下行钟点的外推 / 追赶 / 回退)═════════════
 *
 * 服务端每个广播时间门(约 5Hz)下行一帧 `{t:'clock', hour}`,而渲染是每帧一次 ⇒ 帧间必须外推;
 * 新读数到达时屏幕上的钟点与它总会差一点(网络抖动、服务端世界在高负载下跑得比墙钟慢),
 * 这个差不许变成天色的「啪」一下。取舍:
 *
 *   差 < `CLOCK_SNAP_HOURS`(0.25 游戏小时 = 12.5 秒世界时间)⇒ 平滑追:
 *     屏幕落后 ⇒ 最快 `CLOCK_CATCHUP_MAX_RATE` 倍速赶上;屏幕超前 ⇒ 停摆等服务端追上。
 *     两种都**不倒退**(倒退比跳变更糟:天会先亮一下再暗回来),也不越过服务端。
 *   差 ≥ 阈值 ⇒ 直接对齐:这么大的差不是抖动而是世界换了(读档 / 换房 / 重置),
 *     追 12 秒以上等于让玩家看着错的天色继续走;而一次对齐只发生在世界本来就变了的那一刻。
 *   `fresh`(断线重连后的第一帧)⇒ 无论差多少都对齐:断线期间我们只能自己外推,
 *     服务端那边可能已经读档,「差得少」不能证明「没换世界」。
 *
 * 阈值为什么是 0.25:正常抖动 < 1 秒真实时间 = 0.02 小时,比阈值小一个数量级(不会误对齐);
 * 而读档 / 换房的差通常是小时级。追赶倍速取 2:最快 5 秒内 0.1 小时的差被吃掉,而肉眼可见的
 * 「昼夜加速」要到 3 倍以上才明显(一天本来就是 20 分钟)。
 *
 * 全部是纯函数 + 一个纯数据状态:时间由调用方注入(`boot.ts` 传 `performance.now()` / rAF 时间戳),
 * 不读 Date.now(),不依赖 three / DOM,node 下可测。
 */

/** 差 ≥ 这么多游戏小时就直接对齐,不再平滑(取舍见上)。 */
export const CLOCK_SNAP_HOURS = 0.25;
/** 屏幕落后服务端时的最快追赶倍速(1 = 不追)。 */
export const CLOCK_CATCHUP_MAX_RATE = 2;

/** 钟点每个真实秒走多少小时:一天 `LOCAL_DAY_SEC` 秒走 24 小时(与服务端 `WORLD_DAY_SEC` 同值,见 FND215-8)。 */
const HOURS_PER_SEC = 24 / LOCAL_DAY_SEC;

/**
 * 服务端钟的状态(纯数据)。
 *
 * 不存「每帧累加的钟点」:每个时刻的读数都由锚点**闭式**算出(`serverClockAt`),
 * 所以查询频率、帧率抖动、同一时刻查两次,都得到同一个答案。
 */
export interface ServerClock {
  /** 收到过服务端读数了吗(`false` ⇒ 调用方退回本地占位钟)。 */
  seen: boolean;
  /** 锚点时刻屏幕上的钟点 [0,24)。 */
  shown: number;
  /** 锚点时刻「服务端 − 屏幕」的带符号差(小时,[-12,12));> 0 = 屏幕落后。 */
  gap: number;
  /** 锚点的本地时刻(毫秒;最近一次 `serverClockPush` 的 `nowMs`)。 */
  anchorMs: number;
}

export function makeServerClock(): ServerClock {
  return { seen: false, shown: 0, gap: 0, anchorMs: 0 };
}

/**
 * 带符号的最短钟点差 `a − b`,落在 [-12,12)。
 *
 * 为什么不是 `Math.abs(a - b)`:23.9 点与 0.1 点只差 0.2 小时,朴素的差是 23.8 —— 会被当成「大差」而对齐,
 * 天色在每天午夜都跳一次。
 */
export function signedHourDiff(a: number, b: number): number {
  const d = (((a - b) % 24) + 24) % 24;
  return d >= 12 ? d - 24 : d;
}

/**
 * `nowMs` 时刻屏幕上该显示的钟点 [0,24);从没收到过服务端读数 ⇒ `null`(调用方退回占位钟)。
 *
 * - 屏幕落后(`gap > 0`):按 `1 + (MAX_RATE − 1)` 倍速走,直到差被吃完,之后与服务端外推逐位一致;
 * - 屏幕超前(`gap < 0`):停在原地,直到服务端追上,之后与服务端外推逐位一致;
 * - 查询时刻早于锚点(rAF 时间戳比事件回调早一点点)⇒ 不外推负时长,钟不倒退。
 */
export function serverClockAt(c: ServerClock, nowMs: number): number | null {
  if (!c.seen) return null;
  const dtMs = Number.isFinite(nowMs) ? Math.max(0, nowMs - c.anchorMs) : 0;
  const run = (dtMs / 1000) * HOURS_PER_SEC;
  if (c.gap >= 0) return wrapHour(c.shown + run + Math.min(c.gap, (CLOCK_CATCHUP_MAX_RATE - 1) * run));
  return wrapHour(c.shown + Math.max(0, c.gap + run));
}

/**
 * 收到一帧服务端读数(`hour` 是服务端在**此刻**的钟点)。
 *
 * 新读数是跟「屏幕此刻的钟点」比(`serverClockAt`),不是跟「上一次服务端读数」比:
 * 追赶到一半又来一帧时,从屏幕当前位置接着追,天色不会因为换了目标而抖。
 * 坏数(非有限)整帧忽略,不动状态。
 */
export function serverClockPush(c: ServerClock, hour: number, nowMs: number, fresh: boolean): void {
  if (!Number.isFinite(hour) || !Number.isFinite(nowMs)) return;
  const cur = serverClockAt(c, nowMs);
  const gap = cur === null ? 0 : signedHourDiff(hour, cur);
  if (cur === null || fresh || Math.abs(gap) >= CLOCK_SNAP_HOURS) {
    c.shown = wrapHour(hour);
    c.gap = 0;
  } else {
    c.shown = cur;
    c.gap = gap;
  }
  c.anchorMs = nowMs;
  c.seen = true;
}

/**
 * 解析服务端 `{t:'clock', hour}`:形状对才返回钟点,否则 `null`(整帧作废,由调用方 `onDrop` 留痕)。
 * `hour` 必须是 [0,24) 的有限数:0 点是合法值(不能被当成「没有」),24 不是(服务端取模后不会发)。
 */
export function parseClockFrame(raw: unknown): number | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const f = raw as { t?: unknown; hour?: unknown };
  if (f.t !== 'clock') return null;
  const h = f.hour;
  if (typeof h !== 'number' || !Number.isFinite(h) || h < 0 || h >= 24) return null;
  return h;
}

/**
 * 每帧取钟点的**唯一**口径:调试口 `override` 永远最优先(截图差分靠它,`0` 点也是合法值)⇒
 * 其次服务端钟 ⇒ 从没收到过服务端读数(旧服务端 / 刚进页面)才退回 `localHour`(占位钟,逐位不变)。
 */
export function pickDayHour(override: number | null, c: ServerClock, nowMs: number, localHour: number): number {
  return override ?? serverClockAt(c, nowMs) ?? localHour;
}

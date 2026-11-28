/**
 * 怪的地盘:「这一帧能走到哪儿」的几何判断,纯函数,只此一份。
 *
 * 为什么单拎出来:拴绳圈与禁入区都是「从帧初位置沿线段走,走到哪儿必须停」,与是哪个 AI 写的位移、
 * 一步走多远无关。宿主(`host.ts` 的 `enforceTerritory`)在每只怪的 AI 之后统一调用 ——
 * 规则只有这一份,不靠 25 个 AI 各自自觉(`leash_probe` 曾实测 4 个物种越过拴绳,根因就是规则只写在 FSM 里)。
 * 两个函数都返回「沿线段可走的比例 t ∈ [0,1]」,与宿主既有的 `sweepClampT`(防穿墙)同一口径,取最小值即可合并。
 */

/**
 * 沿线段采样「是否进了禁入区」的步长(格)。取 0.5 与宿主的防穿墙扫掠同一量级:
 * 相邻两个采样点都在区外时,线段最多扎进区里一条弦的矢高 —— 24 格半径的圆上 0.5 长的弦只有 0.0013 格,漏检深度可忽略。
 */
const ZONE_SWEEP_STEP = 0.5;

/** 找到「区外 / 区内」这一对相邻采样点之后的二分次数:精度 = 步长 / 2^8 ≈ 0.002 格。 */
const ZONE_BISECT_ITERS = 8;

/**
 * 把「从 (x0,y0) 走到 (x1,y1)」截在以 (hx,hy) 为心、`limit` 为半径的圆里,返回可走的最大比例 t。
 *
 * 前提:起点在圆内或圆上 —— 调用方用 `limit = max(拴绳, 起点离家距离)` 保证:起点已在拴绳圈外的怪
 * (读档恢复 / 被挤出去)不被瞬移到圈边、也不被冻住,只是「不许比帧初更远」,由召回把它领回来。
 * 圆是凸的,线段至多出圆一次 ⇒ 解一元二次方程即可,不用采样。
 */
export function leashClampT(
  x0: number, y0: number, x1: number, y1: number, hx: number, hy: number, limit: number,
): number {
  const ex = x1 - hx;
  const ey = y1 - hy;
  const lim2 = limit * limit;
  /* 终点在圈里是最常见的一帧:省掉开方。 */
  if (ex * ex + ey * ey <= lim2) return 1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const a = dx * dx + dy * dy;
  if (a === 0) return 1;
  const ox = x0 - hx;
  const oy = y0 - hy;
  const b = 2 * (ox * dx + oy * dy);
  const c = ox * ox + oy * oy - lim2;
  /* 起点在圈内 ⇒ c ≤ 0 ⇒ 判别式 ≥ b² ≥ 0;max(0, ·) 只兜浮点误差。取较大的根 = 出圈的那一点。 */
  const disc = b * b - 4 * a * c;
  const t = (-b + Math.sqrt(Math.max(0, disc))) / (2 * a);
  return Math.min(1, Math.max(0, t));
}

/**
 * 沿线段找「进入禁入区之前」的最远点,返回可走的最大比例 t。返回的点一定在区外。
 *
 * 禁入区只管「从区外迈进区内」:起点已在区里 ⇒ 直接返回 1(区内的怪照旧,不瞬移、不冻住)。
 * `inZone` 是判定函数而不是圆心加半径:判定的唯一事实源是 `spawner.inSafeZone`(半径随房间配置变),
 * 这里不重写一份几何,也就不必在意区的形状。按 `ZONE_SWEEP_STEP` 采样,找到第一对「区外 → 区内」的
 * 相邻采样点后二分到边界,所以怪停在区边而不是离区边半步远。
 */
export function zoneEntryClampT(
  inZone: (x: number, y: number) => boolean, x0: number, y0: number, x1: number, y1: number,
): number {
  if (inZone(x0, y0)) return 1;
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / ZONE_SWEEP_STEP);
  let free = 0;
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    if (!inZone(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)) {
      free = t;
      continue;
    }
    let lo = free;
    let hi = t;
    for (let k = 0; k < ZONE_BISECT_ITERS; k += 1) {
      const mid = (lo + hi) / 2;
      if (inZone(x0 + (x1 - x0) * mid, y0 + (y1 - y0) * mid)) hi = mid;
      else lo = mid;
    }
    return lo;
  }
  return 1;
}

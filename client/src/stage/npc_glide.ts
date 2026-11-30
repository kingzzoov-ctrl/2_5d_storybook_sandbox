/**
 * 居民立牌的平滑(WS-FND-223,纯函数,node 里可测)。
 *
 * ## 为什么需要它
 * 居民在服务端 8Hz 走位,下行搭在 200ms 的门里(最多 5Hz)。立牌若直接摆到下行的坐标,
 * 每 200ms 跳一次,跑步(4 格/秒)时一跳 0.8 格 ⇒ 屏幕上是「一顿一顿地瞬移」,不是走路。
 * 所以立牌自己**每帧**朝最新的下行坐标滑过去;下行坐标只是目标。
 *
 * ## 滑法:按真实时间的指数追赶
 * 每帧走掉剩余距离的 `1 - exp(-dt / τ)`。选指数而不是固定速度,是因为它与帧率无关
 * (一个 0.1 秒的大帧 = 六个 1/60 秒的小帧,掉帧的手机与 144Hz 的屏走得一样快),
 * 而且目标一直在变时不需要「追上了没有」的状态。
 *
 * τ = 0.12 秒是算出来的,不是拍的:下行 5Hz、居民跑 4 格/秒时(最坏情形),
 *   · 目标每 200ms 跳 0.8 格,跳完那一帧的剩余距离约 0.99 格 ⇒ 60Hz 下单帧位移约 0.128 格(顺滑);
 *   · 立牌比居民**真实**位置落后最多约 0.99 格(不会「拖着尾巴」)。
 * τ 再大,顺滑一点但落后超过 1 格;τ 再小,落后少但又开始一顿一顿。判据 `WS-FND-223` 把这两头都钉住了。
 *
 * ## 边界
 * - 剩余距离 ≤ `NPC_GLIDE_SNAP_CELLS` ⇒ 恰好落在目标上(指数永远到不了,不收敛就会让立牌永远在抖);
 * - 剩余距离 > `NPC_GLIDE_TELEPORT_CELLS` ⇒ 一帧到位(读档 / 世界重置 / 久卡后的追帧:不让立牌滑过半张地图);
 * - 目标或时间是坏数(NaN / Infinity / 非正)⇒ 原地不动;立牌当前位置自己是坏数 ⇒ 直接落到目标(自愈)。
 */

/** 立牌现在画在哪(格角口径,与 `NpcWireDef.x / y` 同一口径;摆到场景里时再 +0.5)。 */
export interface NpcShown {
  x: number;
  y: number;
}

/** 追赶的时间常数(秒)。取值依据见文件头。 */
export const NPC_GLIDE_TAU_SEC = 0.12;
/** 剩余距离超过它(格)按传送处理,一帧到位。居民最快 4 格/秒,下行最慢 5Hz ⇒ 正常一跳 ≤ 0.8 格,6 格留足了卡顿余量。 */
export const NPC_GLIDE_TELEPORT_CELLS = 6;
/** 剩余距离不超过它(格)就直接落在目标上。0.01 格在屏幕上不到半个像素。 */
export const NPC_GLIDE_SNAP_CELLS = 0.01;

/** 把 `shown` 朝目标 `(tx, ty)` 滑一帧(就地改 `shown`,返回它本身;热路径不分配)。 */
export function glideNpcInto(shown: NpcShown, tx: number, ty: number, dtSec: number): NpcShown {
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return shown;
  if (!Number.isFinite(shown.x) || !Number.isFinite(shown.y)) {
    shown.x = tx;
    shown.y = ty;
    return shown;
  }
  if (!Number.isFinite(dtSec) || !(dtSec > 0)) return shown;
  const dx = tx - shown.x;
  const dy = ty - shown.y;
  const d = Math.hypot(dx, dy);
  if (d <= NPC_GLIDE_SNAP_CELLS || d > NPC_GLIDE_TELEPORT_CELLS) {
    shown.x = tx;
    shown.y = ty;
    return shown;
  }
  const k = 1 - Math.exp(-dtSec / NPC_GLIDE_TAU_SEC);
  shown.x += dx * k;
  shown.y += dy * k;
  return shown;
}

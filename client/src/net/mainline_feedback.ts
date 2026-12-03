/**
 * 服务端主线进度下行帧(`t:'mainline'`)的客户端解析(WS-FND-311,G27 客户端半边,服务端半边在 `ws_server.ts#pushMainline`)。
 *
 * ## 为什么需要它
 * 主线状态机(`server/src/quests/mainline_wiring.ts`)一直在服务端记账,但此前没有任何下行帧把「现在到第几步」送到客户端,
 * `client/src/ui/mainline_hud.ts#planMainlineHud` 因此没有数据可画。服务端现在随 `{ t:'mainline', s:{ step, stepId, done, progress } }`
 * 下发(握手后第一帧一定有,之后内容变了才来);本文件把线上的 `unknown` 收成 `MainlineWire`,收不成就整帧作废。
 *
 * ## 为什么放在 `net/` 而不是 `ui/` 或 `stage/`
 * 会话层(`session.ts`)要在收帧时就地校验;`net → ui` 会和已有的 `ui → net`(摇杆等)成环,
 * 放在 `net/` 同目录(与 `notice_feedback.ts` / `attack_feedback.ts` 同一手法)不新增任何跨目录依赖边。
 *
 * ## 校验口径
 * - `step`:整数且 ≥ 1。**不卡上界 6**:`mainline_hud.ts` 的设计是「服务端加一步不让客户端当场失效」(文案表里没有的步号退到第 1 步文案),
 *   在这里把 7 当坏帧就会让 HUD 在加步之后整条不更新,比「文案退到第 1 步」更糟。
 * - `stepId`:非空字符串(不认识的 id 由 HUD 按 `step` 兜底)。
 * - `done`:必须是布尔(`'true'` / `1` 不算)。
 * - `progress`:有限数且在 [0, 1]。
 * 任何一项不对整帧作废(收一半 = HUD 画出「第 0 步」之类的谎话,而且没有东西会红);返回的是**新对象**,只带这四个字段,多余字段不外泄。
 */

/**
 * 线上主线进度视图。四个字段与服务端 `quests/mainline.ts#MainlineView`、客户端 `ui/mainline_hud.ts#MainlineHudView` 逐字一致:
 * 三处各自持有结构相同的声明(层次方向固定 `server → shared ← client`,互不 import),靠结构兼容对接(判据 WS-FND-311 钉着)。
 */
export interface MainlineWire {
  /** 当前步号(服务端保证 1..6;全通时停在 6)。 */
  readonly step: number;
  /** 步骤 id(`'gather' | 'craft' | …`;客户端不认识时 HUD 按 `step` 兜底)。 */
  readonly stepId: string;
  /** 六步全通。 */
  readonly done: boolean;
  /** 整体进度 0..1。 */
  readonly progress: number;
}

/** 解一帧 `{t:'mainline', s:{…}}`。形状全对才收;任何一项不对 ⇒ `null`(调用方留痕、旧视图保持原样)。 */
export function parseMainlineFrame(raw: unknown): MainlineWire | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const f = raw as { t?: unknown; s?: unknown };
  if (f.t !== 'mainline') return null;
  const s = f.s;
  if (typeof s !== 'object' || s === null || Array.isArray(s)) return null;
  const v = s as { step?: unknown; stepId?: unknown; done?: unknown; progress?: unknown };
  if (typeof v.step !== 'number' || !Number.isInteger(v.step) || v.step < 1) return null;
  if (typeof v.stepId !== 'string' || v.stepId === '') return null;
  if (typeof v.done !== 'boolean') return null;
  if (typeof v.progress !== 'number' || !Number.isFinite(v.progress) || v.progress < 0 || v.progress > 1) return null;
  return { step: v.step, stepId: v.stepId, done: v.done, progress: v.progress };
}

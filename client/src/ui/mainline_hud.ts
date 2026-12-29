/**
 * **主线 HUD 的一行指引**(纯函数 / 零 DOM / 零 three ⇒ `node` 里可直接断言)。
 *
 * ## 它补的是哪一格
 *
 * `server/src/quests/mainline.ts` 知道「玩家走到第几步了」,但 HUD 上此前**没有一行**
 * 告诉玩家「现在该干什么」。本文件就是那一行:
 * ```text
 * □ 主线 1/6 采集:对着面前的树 / 矿脉 / 灌木按 5(采集),拿到 1 份自然材料
 * ✓ 主线六步全通:采 → 造 → 建 → 打 → 打疼 Boss 都做到了,接下来去炼金台试试 AI 万物炼金
 * ```
 *
 * ## 六步文案各不相同,且与「全通」文案都不同
 *
 * 判据在 `tests/WS-FND-187-mainline.test.ts` FND187-14/15 —— **两两不同**是有牙的:
 * 把六行抄成同一句(或把 `done` 分支写成第 6 步的文案),那两条立刻红。
 *
 * ## 为什么**不 import** `server/src/quests/mainline.ts`
 *
 * 客户端不该依赖服务端模块(层次方向固定:`server → shared ← client`,两边各自持有
 * 结构相同的视图)。这里用**结构化**接口 `MainlineHudView` 对接:字段名 / 含义与
 * `MainlineView` 逐字一致,`mainlineState(state)` 的返回值可以直接喂进 `planMainlineHud`
 * (FND187-17 用一个真实赋值把「两者仍然兼容」钉住);`stepId` 故意收成 `string`,
 * 于是服务端加一步 **不会**让客户端当场编译失败(加步要改的是文案表,不是类型)。
 *
 * ## 兜底:不认识就退到第 1 步,不抛、不返回空串
 *
 * 线上 `stepId` 被污染 / `step` 越界(快照跨版本、老客户端读到新步号)时**必须有一行字**
 * ——空串在 HUD 上等于「这一行不存在」,而玩家**正**需要指引。判据 FND187-16。
 *
 * ## 键盘文案与触屏文案(WS-FND-311,G27)
 *
 * 上面那六行写的是**键位**(「按 5」「按 N」「按空格」),手机上没有键盘,照着读什么也做不了。
 * 所以另有一张**触屏文案表**(`MAINLINE_HUD_TOUCH_ROWS` / `MAINLINE_HUD_TOUCH_DONE_TEXT`),`planMainlineHud(view, { touch: true })` 才用它;
 * 不传第二参 ⇒ 仍是键盘文案(旧调用点与 FND187 的断言一字不动)。触屏文案里出现的按钮名都是屏幕上真实存在的标签,
 * 出处逐项写在 `MAINLINE_HUD_TOUCH_ROWS` 上方,判据 WS-FND-311 会去源文件里核对它们还在;摇杆没有文字标签,所以只写「拖出摇杆」。
 *
 * ## 谁在用它
 *
 * 服务端经 `{t:'mainline'}` 下行帧(`ws_server.ts#pushMainline`)送来当前步,`client/src/net/session.ts` 解码成 `onMainline`,
 * `main.ts` 逐帧把 `planMainlineHud(view, { touch: coarsePointer })` 的结果交给 `ui/mainline_line.ts` 画成一行字。
 */

/** 一步的文案行。 */
export interface MainlineHudRow {
  /** 与 `server/src/quests/mainline.ts#MAINLINE_STEP_IDS` 同值(顺序即步号)。 */
  readonly stepId: string;
  /** 1..6 = 步号;必须等于表内下标 + 1。 */
  readonly order: number;
  /** 这一步的一句话指引(**动作 + 键位 + 判定**,玩家读完就能动)。 */
  readonly hint: string;
}

/**
 * HUD 侧持有的「主线视图」。
 *
 * 字段与 `server/src/quests/mainline.ts#MainlineView` **逐字一致**(`step` / `stepId` /
 * `done` / `progress`)—— 刻意**不 import** 那个模块:客户端不依赖服务端(见文件头),
 * 两者靠**结构**兼容,FND187-17 用一个真实赋值钉住它。
 *
 * `stepId` 是 `string` 而不是六步联合:服务端加一步时,客户端**不该**编译失败 ——
 * 它该做的是补一行文案(`MAINLINE_HUD_ROWS`),而在补上之前兜底会给出第 1 步的指引。
 */
export interface MainlineHudView {
  /** 当前步号 1..6(全通时停在 6)。 */
  readonly step: number;
  /** 步骤 id(`'gather' | 'craft' | ...`;不认识时按 `step` 兜底)。 */
  readonly stepId: string;
  /** 六步全通。 */
  readonly done: boolean;
  /** 整体进度 0..1(本文件不直接用它,保留它是为了与服务端视图**结构一致**)。 */
  readonly progress: number;
}

/** 六步文案表(顺序即步号;`stepId` 与 `MAINLINE_STEP_IDS` 同值)。 */
export const MAINLINE_HUD_ROWS: readonly MainlineHudRow[] = [
  {
    stepId: 'gather',
    order: 1,
    hint: '采集:对着面前的树 / 矿脉 / 灌木按 5(采集),拿到 1 份自然材料',
  },
  {
    stepId: 'craft',
    order: 2,
    hint: '合成:背包同步后，点「制作配方」，做一件材料齐备的工具。暖松石刃斧需要暖松原木×2、云母圆石×2。',
  },
  {
    stepId: 'place',
    order: 3,
    hint: '建造:选中背包里的一块,朝面前那格按 Q(放置),放下 1 个方块或家具',
  },
  {
    stepId: 'travel',
    order: 4,
    hint: '出发:走出出生的营地 / 镇子,踏进另一个区域',
  },
  {
    stepId: 'hunt',
    order: 5,
    hint: '狩猎:出镇靠近果冻怪或野猪(都算)按空格攻击,击杀 1 只野生动物(能驯养的可以放它一马)',
  },
  {
    stepId: 'boss',
    order: 6,
    /* 第 6 步要写明备料:数量照布丁与面粉两张配方,方位是从出生的镇子量起的屏幕上下左右
     * (和指路箭头同一换算)。两张表的这一句由 `WS-FND-900` 按游戏数据逐项对账,改配方或改地图后它会红。 */
    hint: '变强:镇右下采甜莓20、蜂蜜5、小麦10磨面,做布丁选中,镇右祭坛按 T 召唤,按住空格打到半血',
  },
];

/** 六步全通后的收尾文案(**必须与六行步骤文案都不同**,FND187-15)。 */
export const MAINLINE_HUD_DONE_TEXT =
  '主线六步全通:采 → 造 → 建 → 打 → 打疼 Boss 都做到了,接下来去炼金台试试 AI 万物炼金';

/**
 * ★ WS-FND-311(G27):**触屏文案表**(顺序 / `stepId` / `order` 与 `MAINLINE_HUD_ROWS` 逐行对应;`planMainlineHud(view, { touch: true })` 才用它)。
 *
 * 文案里出现的每个按钮名都是屏幕上真实存在的标签(判据 WS-FND-311 会去源文件里核对它们还在,改名即红):
 * ```text
 * 「采集」  client/src/ui/game_hud.ts          `{ key: 'e', text: '采集', bottom: 116 }`   右侧圆钮列
 * 「合成」  client/src/ui/touch_actions.ts     `mk(btnCss(76, 180), layer, '合成')`          右侧圆钮列(点开面板,点一行造一件)
 * 「放置」  client/src/ui/touch_actions.ts     `mk(btnCss(76, 116), layer, '放置')`          右侧圆钮列(放在面前那格)
 * 「攻」    client/src/ui/touch_bar.ts         `{ id: 'attack', label: '攻', … }`            右上角按钮条
 * 「炼」    client/src/ui/alchemy_panel.ts     `el(S_ENTRY, '炼')`                          右侧入口钮(只在触屏挂)
 * ```
 * 两处**没有文字标签**的操作只写动作、不编按钮名:走路(浮动摇杆落在手指底下,没有固定的钮)与选方块(底部快捷栏的格子是图标,不是文字钮)。
 *
 * 与键盘表的区别:不写「站到工作台旁」,也不写任何键名。
 * 「不写工作台」的依据只有读码:`server/src/net/actions/craft.ts` 里除了 `station === 505` 的「已解锁高级锻造」闸(判的是玩家解锁状态,不是站位),
 * 没有任何按站位 / 距离判工作台的代码,201 的 `station` 是 502(内容表元数据)。**没有真浏览器的站位对照**:G27 那次 `CRAFT ok`
 * 的读数没有记玩家当时站在哪,所以这里不断言「站在营地外也能合成」,只是不替服务端编一个它没有的前置。
 */
export const MAINLINE_HUD_TOUCH_ROWS: readonly MainlineHudRow[] = [
  {
    stepId: 'gather',
    order: 1,
    hint: '采集:走到树 / 矿脉 / 灌木前,点右侧「采集」钮,拿到 1 份自然材料',
  },
  {
    stepId: 'craft',
    order: 2,
    hint: '合成:点右侧「合成」钮,在面板里点一件工具来造,例:暖松石刃斧',
  },
  {
    stepId: 'place',
    order: 3,
    hint: '建造:点底部快捷栏选中一块,再点右侧「放置」钮,放在面前那格',
  },
  {
    stepId: 'travel',
    order: 4,
    hint: '出发:按住屏幕拖出摇杆走路,走出出生的营地 / 镇子,进入另一个区域',
  },
  {
    stepId: 'hunt',
    order: 5,
    hint: '狩猎:出镇走近果冻怪或野猪(都算),点右上角「攻」钮,击杀 1 只野生动物',
  },
  {
    stepId: 'boss',
    order: 6,
    hint: '变强:镇右下采甜莓20、蜂蜜5、小麦10磨面,做布丁,镇右祭坛点提示卡召唤,点「攻」打到半血',
  },
];

/** 触屏版收尾文案(**必须与触屏六行都不同**;「炼」钮是触屏上 AI 万物炼金的入口,键盘版说的「炼金台」在手机上没有对应物)。 */
export const MAINLINE_HUD_TOUCH_DONE_TEXT =
  '主线六步全通:采造建打都做到了,接下来点右侧「炼」钮试试 AI 万物炼金';

/** 未完成行的行首标记(`□` = 待办)。 */
export const MAINLINE_HUD_TODO_MARK = '□';
/** 全通行首标记(`✓` = 那个勾)。 */
export const MAINLINE_HUD_DONE_MARK = '✓';

/** `planMainlineHud` 的返回:一行文本 + 那个勾。 */
export interface MainlineHudPlan {
  /** HUD 直接画这一行(非空;不认识的状态退到第 1 步)。 */
  readonly text: string;
  /** 六步全通(`${text}` 是收尾文案)。 */
  readonly done: boolean;
}

/**
 * 收窄视图:`step` 只认 `[1, 6]` 的整数,其它一律按「不知道第几步」处理(`0`)。
 *
 * ⚠️ **不夹到边界**:越界 `step: 99` 若夹成 6,HUD 会写「6/6 变强:把 Boss 打掉一半」——
 * 那是**谎报**,玩家会以为打 Boss 已经开始了。夹到 1 同样是猜。不知道就退到第 1 步的
 * 指引(至少那一句永远是真的:「先采集」)。
 */
function normalizeView(view: MainlineHudView | null | undefined): { step: number; stepId: string; done: boolean } {
  const raw = (view ?? {}) as { step?: unknown; stepId?: unknown; done?: unknown };
  const step = typeof raw.step === 'number' && Number.isInteger(raw.step)
    && raw.step >= 1 && raw.step <= MAINLINE_HUD_ROWS.length
    ? raw.step
    : 0;
  const stepId = typeof raw.stepId === 'string' ? raw.stepId : '';
  return { step, stepId, done: raw.done === true };
}

/** 取那一步的文案:先按 `stepId` 认,`stepId` 不认识再按步号认,都认不出 ⇒ 第 1 步。`rows` 是键盘表或触屏表(两张表逐行对应)。 */
function rowFor(rows: readonly MainlineHudRow[], stepId: string, step: number): MainlineHudRow {
  const byId = rows.find((r) => r.stepId === stepId);
  if (byId !== undefined) return byId;
  const byOrder = rows[step - 1];
  return byOrder ?? rows[0];
}

/** `planMainlineHud` 的可选第二参。 */
export interface MainlineHudOptions {
  /** `true` ⇒ 用触屏文案表(按钮名);缺省 / `false` ⇒ 键盘文案表(键位名),与 WS-FND-311 之前逐字一致。 */
  readonly touch?: boolean;
}

/**
 * 视图 → HUD 一行。
 *
 * 语义:
 *   · 每一步一句**不同**的指引,句首是 `□ 主线 n/6`;
 *   · `done === true` ⇒ 换成收尾文案(`✓` 开头),`done` 照实回 `true`;
 *   · 未知 `stepId` / 越界 `step` / `null` ⇒ 退到第 1 步文案,**不抛**,`done` 仍照实判;
 *   · ★ WS-FND-311:`options.touch === true` ⇒ 六步与收尾都换成触屏文案(按钮名),其余语义(句首标记、兜底、`done`)与键盘版一致;
 *     不传第二参 ⇒ 键盘文案,旧调用点与 FND187 的断言一字不动。
 */
export function planMainlineHud(
  view: MainlineHudView | null | undefined,
  options?: MainlineHudOptions,
): MainlineHudPlan {
  const touch = options?.touch === true;
  const rows = touch ? MAINLINE_HUD_TOUCH_ROWS : MAINLINE_HUD_ROWS;
  const safe = normalizeView(view);
  if (safe.done) {
    return { text: `${MAINLINE_HUD_DONE_MARK} ${touch ? MAINLINE_HUD_TOUCH_DONE_TEXT : MAINLINE_HUD_DONE_TEXT}`, done: true };
  }
  const row = rowFor(rows, safe.stepId, safe.step);
  return {
    text: `${MAINLINE_HUD_TODO_MARK} 主线 ${row.order}/${rows.length} ${row.hint}`,
    done: false,
  };
}

type HuntPoint = Readonly<{ x: number; y: number; hp: number }>;
type HuntMob = HuntPoint & Readonly<{ id: string; mobId: string; tameOwnerId: string }>;
const bearings = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'] as const;
const livePoint = (p: HuntPoint) =>
  Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.hp) && p.hp > 0;

type StickProjection = (dx: number, dy: number) => { x: number; y: number };
function directionOf(dx:number,dy:number,mapToStick:StickProjection) {
  const move=mapToStick(dx,dy);
  return bearings[(Math.round(Math.atan2(move.y,move.x)*4/Math.PI)+8)%8]!;
}

/** G82. Keep the static fifth-step hint when no live hunt is visible
 * unless the caller can also identify the original ordinary map.
 * No spawn prediction, pathfinding, target selection or simulated attack. */
export function planHuntBearing(
  view: MainlineHudView | null, me: HuntPoint | undefined, wildlife: readonly HuntMob[],
  selected: string | null, touch: boolean, mapToStick: StickProjection,
): MainlineHudPlan | null {
  if (view?.step !== 5 || view.stepId !== 'hunt' || view.done !== false || !me || !livePoint(me)) return null;
  let best: HuntMob | undefined, distance = Infinity;
  for (const mob of wildlife) {
    if ((mob.mobId !== 'mob_slime_green' && mob.mobId !== 'mob_boar') ||
        !mob.id || mob.tameOwnerId !== '' || !livePoint(mob) ||
        (selected !== null && mob.id !== selected)) continue;
    const d = Math.hypot(mob.x - me.x, mob.y - me.y);
    if (!Number.isFinite(d)) continue;
    if (!best || d < distance || (d === distance && mob.id < best.id)) {
      best = mob;
      distance = d;
    }
  }
  if (!best) return null;
  const name = best.mobId === 'mob_boar' ? '野猪' : '甜莓果冻怪';
  const arrow = directionOf(best.x - me.x, best.y - me.y, mapToStick);
  const where = distance < 1 ? '就在身旁' : arrow + ' 约' + Math.round(distance) + '格';
  const action = selected !== null
    ? (touch ? '已选中，按「攻」' : '已选中，按空格')
    : (touch ? '靠近点选后按「攻」' : '空格打最近目标');
  return { text: MAINLINE_HUD_TODO_MARK + ' 主线 5/6 击杀 1 只 · ' + name + ' ' + where + ' · ' + action, done: false };
}

// Static landmarks, never live targets. Derived from planCamps(overworld())
// in the ordinary map. FND844-8 compares every point with the server roster.
export const FIRST_HUNT_CAMPS = Object.freeze(([
  [204.5,186.5], [318.5,196.5], [321.5,249.5], [309.5,288.5],
  [330.5,321.5], [240.5,324.5], [285.5,327.5],
] as const).map(([x,y]) => Object.freeze({x,y})));

function planHuntCamp(view: MainlineHudView | null, me: HuntPoint, mapToStick: StickProjection): MainlineHudPlan | null {
  if (view?.step !== 5 || view.stepId !== 'hunt' || view.done !== false || !livePoint(me)) return null;
  let nearest: {x:number;y:number} | null = null, range=Infinity;
  for (const point of FIRST_HUNT_CAMPS) {
    const d=Math.hypot(point.x-me.x,point.y-me.y);
    if (d<range) {nearest=point;range=d;}
  }
  if (!nearest) return null;
  // A player standing on the camp prevents spawning nearby. Stop directing
  // them inward at the perimeter, well inside the server's wake distance.
  const lead=MAINLINE_HUD_TODO_MARK+' 主线 5/6 暂未见猎物 · ';
  const where=range<16 ? '离果冻怪营地稍远些，在外围找找' :
    range<=24 ? '在果冻怪营地外围找找' :
    '果冻怪营地 '+directionOf(nearest.x-me.x,nearest.y-me.y,mapToStick)+' 直线约'+Math.round(range)+'格';
  return {text:lead+where,done:false};
}

/** G96: a confirmed current ordinary phone bag already holds the original
 * pudding. Only the text changes, never an offering/attack action or step.
 * Without that complete bag or with zero pudding, keep the authored old hint.
 */
export function planOriginalBoboPuddingReady(
  view: MainlineHudView | null, ownPuddingCount: unknown,
): MainlineHudPlan | null {
  if (view?.step !== 6 || view.stepId !== 'boss' || view.done !== false ||
      typeof ownPuddingCount !== 'number' || !Number.isSafeInteger(ownPuddingCount) ||
      ownPuddingCount < 1) return null;
  return {
    text: MAINLINE_HUD_TODO_MARK + ' 主线 6/6 变强:布丁已备，镇右祭坛点提示卡召唤；若已召唤，点「攻」打到半血',
    done: false,
  };
}

/** G84. The landmark and use radius come from the actual offering prompt.
 * Arrows describe only the next checked leg. A static landmark or live
 * fight alone must never supply a route through unconfirmed terrain. */
function planFirstCourt(
  view: MainlineHudView | null, me: HuntPoint, altar: Readonly<{ x: number; y: number }>, range: number,
  mode: 'carry' | 'offer' | 'check' | 'select' | 'attack', mapToStick: StickProjection,
  leg: Readonly<{ dx: number; dy: number; steps: number }> | null,
): MainlineHudPlan | null {
  if (view?.step !== 6 || view.stepId !== 'boss' || view.done !== false || !livePoint(me)) return null;
  const dx = altar.x - me.x, dy = altar.y - me.y, distance = Math.hypot(dx, dy);
  if (!Number.isFinite(distance) || !Number.isFinite(range) || range <= 0) return null;
  const lead = MAINLINE_HUD_TODO_MARK + ' 主线 6/6 ';
  if (distance > range) {
    if (mode === 'carry' && leg) {
      const arrow = directionOf(leg.dx, leg.dy, mapToStick);
      if (leg.steps === 0) return { text: lead + '去祭坛 · 轻推 ' + arrow + ' 对准脚下格中央', done: false };
      return { text: lead + '布丁已备，去祭坛 ' + arrow + ' 前段约' + leg.steps + '格', done: false };
    }
    const hint = mode === 'carry' || mode === 'offer' ? '布丁已备，镇右祭坛 · 路段待核' :
      mode === 'check' ? '草甸祭坛 · 留意果冻国王的位置和血条' : '果冻国王在祭坛，留意地面红圈';
    return { text: lead + hint, done: false };
  }
  const next = {
    carry: '布丁已备，在祭坛旁挪一步，等献祭卡',
    offer: '布丁已备，点献祭提示卡尝试召唤',
    check: '在祭坛旁核对果冻国王的位置和血条',
    select: '点选果冻国王，留意地面红圈',
    attack: '已选果冻国王，躲开红圈，靠近按「攻」打到半血',
  };
  return { text: lead + next[mode], done: false };
}

/* `main.ts` 从本模块只导入 `planMainlineHud` 这一个名字(`WS-FND-311` 钉着那行原文,`315` / `501` 限定主线相关导入为三行),
 * 所以猎物和备好祭品的只读指引都挂在它上面取用,不另开导入行。 */
planMainlineHud.huntBearing = planHuntBearing;
planMainlineHud.huntCamp = planHuntCamp;
planMainlineHud.puddingReady = planOriginalBoboPuddingReady;
planMainlineHud.firstCourt = planFirstCourt;

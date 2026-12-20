/**
 * ★ WS-FND-481:触屏「点地」的换算 —— 屏幕点 → 格子(G10 剩项「点地放置」的换算那一半;纯函数,零 DOM)。
 *
 * ## 为什么在 main 侧再造一台逻辑相机
 * 画面相机 `isoCam` 是 `three/boot.ts` 的局部变量,`BootHandle` 没有读口;`handle.summary()` 却已经带着
 * 还原它所需的四项:`cameraFocus{x,y}` / `zoom` / `cameraFocusZ` / `viewport[w,h]`
 * (恰是 `boot.ts#cameraAtFocus()` 造相机的全部输入)。所以这里**只**把这四项喂给 `iso_camera.ts#createCamera`,
 * 反投影仍是 `iso_camera.ts#unprojectScreenToGrid`,不另写第二套三角函数(判据 481-9 钉源码)。
 * ⚠️ 四项缺一项,换算就整体偏格:`focusZ` 漏写 = 跳跃时偏半格以上(WS-FND-48),`zoom` 漏写 = 偏到一倍(WS-FND-288),
 * 所以 481-1 逐字段深比。
 *
 * ## 为什么要沿视线逐层找,而不是一律按 gz = 0 反投影
 * 正交斜俯视下,台地(z = 1 / 2)顶面上的点若按 gz = 0 反投影,会落到离它约 z 格对角之外的另一格(481-5 对照)。
 * 地形是整数层的地形柱(`ELEV_TO_Z`),所以从最高一层往下逐层反投影,第一根「地面不低于本层」的柱就是视线先碰到的格:
 * 台地挡住身后的平地(481-7),深坑里点坑底落坑底(481-6),窄沟沟底被沟沿挡住时落在沟沿(与画面一致:看不到的格点不到)。
 *
 * 依赖方向:`ui` → `stage`(WS-FND-244 边表已有 `ui/blueprint.ts` 同款 import),不碰 three / net 之外的层。
 */
import { createCamera, pixelScale, projectGridToScreen, unprojectScreenToGrid, type IsoCamera } from '../stage/iso_camera.ts';
import { SPRITE_CELL_WORLD } from '../stage/assembly_math.ts';
import { BOSS_TARGET_PREFIX, type BossPlaceWire } from '../stage/boss_places.ts';
import { ELEV_TO_Z } from '../stage/tile_mesh.ts';
import { standZOf } from '../stage/ground_height.ts';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * 用 `boot.summary()` 的四项还原一台与 `boot.ts#cameraAtFocus()` 同口径的逻辑相机。
 * 读数不全 / 不是有限数 / 缩放或视口非正 ⇒ `null`(不猜相机,调用方退回基线行为)。
 */
export function cameraFromSummary(s: unknown): IsoCamera | null {
  if (typeof s !== 'object' || s === null) return null;
  const r = s as { cameraFocus?: unknown; zoom?: unknown; cameraFocusZ?: unknown; viewport?: unknown };
  const f = r.cameraFocus;
  if (typeof f !== 'object' || f === null) return null;
  const fx = (f as { x?: unknown }).x;
  const fy = (f as { y?: unknown }).y;
  const vp = r.viewport;
  if (!isNum(fx) || !isNum(fy) || !isNum(r.zoom) || r.zoom <= 0 || !isNum(r.cameraFocusZ)) return null;
  if (!Array.isArray(vp) || vp.length < 2) return null;
  const w: unknown = vp[0];
  const h: unknown = vp[1];
  if (!isNum(w) || !isNum(h) || w <= 0 || h <= 0) return null;
  const cam = createCamera(w, h);
  cam.focusX = fx;
  cam.focusY = fy;
  cam.focusZ = r.cameraFocusZ;
  cam.zoom = r.zoom;
  return cam;
}

/** 地形柱的层高,从高到低(`ELEV_TO_Z` = [-1, 0, 1, 2];排序一次,逐点换算不再排)。 */
const LEVELS_DESC: readonly number[] = [...ELEV_TO_Z].sort((a, b) => b - a);

/**
 * 屏幕点 → 被点中的格(整数格坐标);算不出 ⇒ `null`。
 *
 * `groundZOf(cx, cy)` 给该格地形顶面的海拔(块没到 / 非有限 ⇒ 按 0,与 `boot.ts` 里 `zAt.get(..) ?? 0` 同口径)。
 * 命中规则:自最高层向下,第一个「该层平面上的落点所在格,地面不低于本层」的格(沿视线进入的第一根地形柱)。
 */
export function cellAtScreen(
  sx: number,
  sy: number,
  cam: IsoCamera,
  groundZOf: (cx: number, cy: number) => number,
): { x: number; y: number } | null {
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
  for (const level of LEVELS_DESC) {
    const p = unprojectScreenToGrid(sx, sy, cam, level);
    if (!Number.isFinite(p.gx) || !Number.isFinite(p.gy)) return null;
    const cx = Math.floor(p.gx);
    const cy = Math.floor(p.gy);
    const raw = groundZOf(cx, cy);
    const ground = Number.isFinite(raw) ? raw : 0;
    if (ground >= level) return { x: cx, y: cy };
  }
  return null;
}

/* ═══════ ★ WS-FND-482:点中怪 / Boss ⇒ 选中;点放模式开着点空地 ⇒ 点地放置;其余 ⇒ 基线 ═══════
 *
 * 命中盘在**屏幕像素**里算:正交斜俯视下怪是一张直立的立牌,玩家手指点的是「看得见的那个身子」,
 * 而不是它脚下那一格(点它头顶换算出来的格会落到它身后好几格)。
 * 三个像素常量与两个立牌倍数是车道定的、没有手册依据:`PICK_HEAD_RATIO` 与 `three/boot.ts` 名牌的
 * `NAMEPLATE_HEAD_RATIO` 同值,`MOB_SPRITE_CELLS` / `BOSS_SPRITE_CELLS` 与 boot.ts 的 `MOB_SIZE_WORLD` / `BOSS_SPRITE_WORLD`
 * 同倍数(boot.ts 的那几个是私有常量,本车道不碰它,由 WS-FND-485 读 boot.ts 源码钉「两处同值」)。 */

/** 命中盘最小半宽(像素):小怪身子窄,但指尖不会比这更准。 */
export const PICK_MIN_HALF_W_PX = 22;
/** 命中盘竖向余量(像素):脚下与头顶各放宽这么多,手指落在边缘附近也算点中。 */
export const PICK_SLOP_PX = 12;
/** 身子占立牌边长的比例(脚到头):与 boot.ts 的 `NAMEPLATE_HEAD_RATIO` 同值。 */
export const PICK_HEAD_RATIO = 0.55;
/** 小怪立牌边长(格宽的倍数),与 boot.ts 的 `MOB_SIZE_WORLD` 同倍数。 */
const MOB_SPRITE_CELLS = 2.0;
/** Boss 立牌边长(格宽的倍数),与 boot.ts 的 `BOSS_SPRITE_WORLD` 同倍数。 */
const BOSS_SPRITE_CELLS = 3.5;

/** 一个可被点选的目标:`id` 就是发给服务端的攻击目标 id(Boss 带 `boss:` 前缀),`x / y` 是线上格角坐标。 */
export interface PickTarget {
  id: string;
  x: number;
  y: number;
  boss: boolean;
  z?: number;
}

/**
 * 把快照里的野怪与 Boss 站位折成可点选的目标。
 * 已驯养的(`tameOwnerId` 非空,立牌键是 `pet:`,不是敌人)、血量不是正有限数的、坐标非有限的不收;顺序 = 小怪在前、Boss 在后。
 */
export function pickableTargets(
  wildlife: readonly { id: string; x: number; y: number; z?: number; hp: number; tameOwnerId: string }[],
  bosses: readonly BossPlaceWire[],
): PickTarget[] {
  const out: PickTarget[] = [];
  for (const w of wildlife) {
    if (w.tameOwnerId !== '') continue;
    if (!Number.isFinite(w.hp) || w.hp <= 0 || !Number.isFinite(w.x) || !Number.isFinite(w.y)) continue;
    const z = w.z;
    out.push({ id: w.id, x: w.x, y: w.y, boss: false, ...(isNum(z) && z !== 0 ? { z } : {}) });
  }
  for (const b of bosses) {
    if (!Number.isFinite(b.x) || !Number.isFinite(b.y)) continue;
    out.push({ id: `${BOSS_TARGET_PREFIX}${b.bossId}`, x: b.x, y: b.y, boss: true });
  }
  return out;
}

/**
 * 屏幕点 → 被点中的目标(没点中 ⇒ `null`)。
 *
 * 脚点在立牌格心(线上坐标 +0.5)。普通野怪有实际非零高度时，按立牌脚下格的高程和 standZOf 投影；其他目标沿用原地面投影。
 * 命中盘 = 脚点往上一个身高的竖条:横向 ±max(最小半宽, 身高 / 2),竖向 [脚下余量, 头顶 + 余量]。
 * 多个重叠 ⇒ 取「点击点离身体中心最近」的那只,并列按 id 升序;结果与传入顺序无关。
 */
export function pickTargetAtScreen(
  sx: number,
  sy: number,
  cam: IsoCamera,
  targets: readonly PickTarget[],
  groundZOf: (cx: number, cy: number) => number,
): PickTarget | null {
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
  const k = pixelScale(cam);
  let best: PickTarget | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const t of targets) {
    const gx = t.x + 0.5;
    const gy = t.y + 0.5;
    const z = !t.boss && isNum(t.z) && t.z !== 0 ? t.z : undefined;
    const raw = z === undefined
      ? groundZOf(Math.floor(t.x), Math.floor(t.y))
      : groundZOf(Math.floor(gx), Math.floor(gy));
    const footZ = z === undefined ? (isNum(raw) ? raw : 0) : standZOf(raw, z);
    const foot = projectGridToScreen(gx, gy, footZ, cam);
    const bodyH = (t.boss ? BOSS_SPRITE_CELLS : MOB_SPRITE_CELLS) * SPRITE_CELL_WORLD * PICK_HEAD_RATIO * k;
    const halfW = Math.max(PICK_MIN_HALF_W_PX, bodyH / 2);
    const above = foot.y - sy;
    if (Math.abs(sx - foot.x) > halfW || above < -PICK_SLOP_PX || above > bodyH + PICK_SLOP_PX) continue;
    const d = Math.hypot(sx - foot.x, sy - (foot.y - bodyH / 2));
    if (d < bestD || (d === bestD && best !== null && t.id < best.id)) {
      best = t;
      bestD = d;
    }
  }
  return best;
}

/** 一次轻点的去向:`baseline` = 走原来的链路(轻点 = 攻击,选中了打选中、没选中打最近)。 */
export type TapDecision =
  | { kind: 'baseline' }
  | { kind: 'select'; id: string }
  | { kind: 'place'; cell: { x: number; y: number } };

export interface DecideTapInput {
  sx: number;
  sy: number;
  /** 相机读不到(`cameraFromSummary` 给 `null`)⇒ 一律退回基线,不猜格子。 */
  cam: IsoCamera | null;
  targets: readonly PickTarget[];
  groundZOf: (cx: number, cy: number) => number;
  placeMode: boolean;
}

/**
 * 轻点分派,优先级自上而下命中即止:点中怪 / Boss ⇒ `select`(哪怕点放模式开着,实体优先于放块)>
 * 点放模式开着点到地面 ⇒ `place`(格 = `cellAtScreen` 的结果)> `baseline`。
 * 点放模式**关着**时永远不会返回 `place`:这是「不让玩家每次想打怪都放出方块」的唯一保证(`lastItemId` 在背包非空时几乎恒非 0)。
 */
export function decideTap(i: DecideTapInput): TapDecision {
  if (i.cam === null || !Number.isFinite(i.sx) || !Number.isFinite(i.sy)) return { kind: 'baseline' };
  const hit = pickTargetAtScreen(i.sx, i.sy, i.cam, i.targets, i.groundZOf);
  if (hit !== null) return { kind: 'select', id: hit.id };
  if (!i.placeMode) return { kind: 'baseline' };
  const cell = cellAtScreen(i.sx, i.sy, i.cam, i.groundZOf);
  return cell === null ? { kind: 'baseline' } : { kind: 'place', cell };
}

/**
 * 点放模式的状态机(状态 = 开启时手上那件物品的 id,0 = 关):快捷栏「再点一下正拿在手上的那一格」切换。
 * 点别的物品 ⇒ 关;手上没东西 / id 不是正整数 ⇒ 不开。
 */
export function nextPlaceMode(mode: number, held: number, tapped: number): number {
  if (tapped !== held || !Number.isInteger(held) || held <= 0) return 0;
  return mode === held ? 0 : held;
}

/** 点放模式现在开着吗:记下的那件仍是手上的那件。手持物被任何别的路径改掉 ⇒ 自动视为关,不需要钩子去清。 */
export function placeModeOn(mode: number, held: number): boolean {
  return Number.isInteger(mode) && mode > 0 && mode === held;
}

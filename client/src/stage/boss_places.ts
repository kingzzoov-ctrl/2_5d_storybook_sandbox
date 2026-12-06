/**
 * Boss 的客户端半边(WS-FND-231,G10 第三刀):纯函数,node 里可测。
 *
 * ## 为什么需要它
 * 线上 `BossState`(冻结层)只有血量 / 阶段 / 地面预警锚点,没有 Boss 自己站在哪;
 * 服务端(WS-FND-230)因此另发 `{t:'bossAt', items:[[bossId, x, y], …]}`。没有这一半,
 * 召唤成功后玩家屏幕上只多一条血条,没有 Boss 本体,「攻」永远只会去打最近的小怪。
 * 本模块只做三件事:解帧、算立牌计划、在「最近的小怪」与「够得着的 Boss」之间选攻击目标。
 * 摆到场景里 / 接按键是 `three/boot.ts` 与 `main.ts` 的事(它们有注入验证判据)。
 *
 * ## 美术
 * 图集里没有 Boss 专属图。八个 Boss 各借一张气质相近的小怪的图、画得更大;内容表之外的 Boss 用兜底物种,
 * 「画一只史莱姆」比「不画」好 —— 后者会让玩家对着空地按攻击。
 *
 * ## 坐标口径
 * 与地面物品 / 野怪同一套:线上给的是格角坐标,立牌画在 +0.5(格心);判距用线上坐标直接比。
 */

import { BOSS_BY_ID } from '../../../shared/constants/bosses.ts';
import { MOB_BY_ID } from '../../../shared/constants/mobs.ts';
import { cellIndexFromId } from './assembly_math.ts';
import { entityAtlasId } from './entity_sprites.ts';

/** 线上的一只 Boss 站位(服务端 `bossPlacesOf` 的一项)。 */
export interface BossPlaceWire {
  bossId: string;
  x: number;
  y: number;
}

/** 单帧最多收几只。与内容表里的 Boss 数同值,判据 FND231-1 互锁:内容表加了第九只而这里没跟着改 ⇒ 红。 */
export const BOSS_WIRE_MAX = 8;
/**
 * 点「攻」时 Boss 够得着的半径(格,含边界)。与服务端 `AOI_WAKE_DISTANCE` 同值,判据 FND231-3 互锁:
 * 不一致 ⇒ 选了服务端必拒的 Boss(按下去没反应),或漏掉能打的。
 */
export const BOSS_TARGET_RANGE = 32;
/** 攻击目标 id 的 Boss 前缀;与服务端 `bossTargetOf` 认的是同一个字面量。 */
export const BOSS_TARGET_PREFIX = 'boss:';
/** 内容表之外的 Boss 借谁的图(兜底)。 */
export const BOSS_FALLBACK_MOB = 'mob_slime_green';

/** 八个 Boss 各借哪只小怪的图(判据 FND231-2 逐项钉死)。 */
const BOSS_BORROW: ReadonlyMap<string, string> = new Map([
  ['boss_jelly_king', 'mob_slime_green'],
  ['boss_beaver_mecha', 'mob_beaver'],
  ['boss_fox_kitsune', 'mob_tanuki'],
  ['boss_crab_kraken', 'mob_crab_river'],
  ['boss_scorpion_pharaoh', 'mob_scorpion'],
  ['boss_ginger_troll', 'mob_ginger_imp'],
  ['boss_sky_whale', 'mob_sky_manta'],
  ['boss_chronos_colossus', 'mob_clock_knight'],
]);

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * 解一帧 Boss 站位下行。形状全对才收;**任何一行不对整帧作废**(返回 `null`,由调用方留痕):
 * 悄悄丢掉坏行 = 屏幕上少画一只 Boss、而没有任何东西会红。超过 `BOSS_WIRE_MAX` 只只取前面的。
 * 不是位置帧(`t` 不是 `'bossAt'`)也返回 `null`。
 */
export function parseBossFrame(raw: unknown): BossPlaceWire[] | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const f = raw as { t?: unknown; items?: unknown };
  if (f.t !== 'bossAt' || !Array.isArray(f.items)) return null;
  const rows: unknown[] = f.items.slice(0, BOSS_WIRE_MAX);
  const out: BossPlaceWire[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 3) return null;
    const [bossId, x, y] = row as unknown[];
    if (typeof bossId !== 'string' || bossId === '' || !isFiniteNum(x) || !isFiniteNum(y)) return null;
    out.push({ bossId, x, y });
  }
  return out;
}

/** 一条 Boss 立牌计划(纯数据;摆放由装配层做)。 */
export interface BossSpritePlan {
  /** 立牌的稳定键 = `boss:<bossId>`:只取决于是哪一只 ⇒ 它走动 / 别的 Boss 退场都不会让立牌换手。 */
  key: string;
  bossId: string;
  x: number;
  y: number;
  /** 图集格下标(借来的那只小怪的格;内容表之外 ⇒ 兜底物种的格)。 */
  atlasCell: number;
}

const cellOfMob = (mobId: string): number => cellIndexFromId(entityAtlasId('mob', mobId, ''));

/** Boss 表 → 立牌计划(顺序与输入一致)。 */
export function planBossSprites(list: readonly BossPlaceWire[]): BossSpritePlan[] {
  return list.map((b) => {
    const own = cellOfMob(BOSS_BORROW.get(b.bossId) ?? BOSS_FALLBACK_MOB);
    return {
      key: `${BOSS_TARGET_PREFIX}${b.bossId}`,
      bossId: b.bossId,
      x: b.x,
      y: b.y,
      atlasCell: own >= 0 ? own : cellOfMob(BOSS_FALLBACK_MOB),
    };
  });
}

/** 点「攻」要打的目标(`id` 就是 `session.sendAttack({ mobId })` 的那个 id)。 */
export interface AttackTarget {
  id: string;
  d: number;
  boss: boolean;
}

/**
 * 在「最近的小怪」与「够得着的 Boss」之间选攻击目标。
 *
 * - Boss 只有在 `range`(含边界,按真实欧氏距离)以内、且**严格**比最近的小怪更近时才被选中 ——
 *   平局打小怪,免得 Boss 抢走贴身小怪的攻击。
 * - 多只 Boss 取最近的,平局取先出现的(与列表顺序无关的只有「近」这一条)。
 * - 玩家位置或范围不是有限数 ⇒ 不猜 Boss,照旧打小怪(猜出来的目标会让攻击落空)。
 */
export function pickAttackTarget(
  mob: { id: string; d: number } | null,
  bosses: readonly BossPlaceWire[],
  from: { x: number; y: number },
  range: number = BOSS_TARGET_RANGE,
): AttackTarget | null {
  const mobPick: AttackTarget | null = mob === null ? null : { id: mob.id, d: mob.d, boss: false };
  if (!Number.isFinite(from.x) || !Number.isFinite(from.y) || !Number.isFinite(range)) return mobPick;
  let best: AttackTarget | null = null;
  for (const b of bosses) {
    const d = Math.hypot(b.x - from.x, b.y - from.y);
    if (d <= range && (best === null || d < best.d)) best = { id: `${BOSS_TARGET_PREFIX}${b.bossId}`, d, boss: true };
  }
  if (best === null) return mobPick;
  if (mobPick !== null && mobPick.d <= best.d) return mobPick;
  return best;
}

/**
 * ★ WS-FND-483:目标的显示名。口径与 `net/attack_feedback.ts#targetName`(「已发攻击」「够不着」两句用的那份)一致:
 * Boss(`boss:<id>` 或 `boss_*`)查 Boss 表,小怪实例 id `mob_x#3` 去掉序号查小怪表,认不得 ⇒ 如实写号。
 * ⚠️ 这里不能 import `net/`(`stage` 只依赖 `shared`,WS-FND-244 钉着;`attack_feedback` 反过来还 import 本文件),
 * 所以照抄一份,由 `WS-FND-483` 的 FND483-8 逐个 id 钉死两处同值。
 */
export function targetLabelOf(id: string): string {
  if (id.startsWith(BOSS_TARGET_PREFIX)) return BOSS_BY_ID.get(id.slice(BOSS_TARGET_PREFIX.length))?.name ?? id;
  if (id.startsWith('boss_')) return BOSS_BY_ID.get(id)?.name ?? id;
  return MOB_BY_ID.get(id.replace(/#\d+$/, ''))?.name ?? id;
}

/** 选中目标的判定结局:没选中 / 仍有效 / 失效(带一句人话,调用方清掉选中并回落到最近目标)。 */
export type SelectionVerdict =
  | { kind: 'none' }
  | { kind: 'keep'; target: AttackTarget }
  | { kind: 'drop'; reason: string };

/**
 * ★ WS-FND-483(G10 / V5 剩项:点「攻」打的是最近的怪,不是玩家点的那只):选中的目标还作不作数。
 *
 * - `sel` 为 `null` ⇒ `none`:调用方照旧走 `pickAttackTarget`(与基线逐项相同)。
 * - 玩家位置或范围不是有限数 ⇒ `none`:算不出距离就不猜(与 `pickAttackTarget` 同一条纪律),不让一次坏读数清掉玩家的选择。
 * - 选中的是 Boss(id 以 `boss:` 开头)⇒ 只认站位表里**那一只**,不取最近的 Boss;否则按实例 id 找小怪。
 * - 失效三种:不在快照 / 站位表里、血量不是正有限数、坐标不是有限数 ⇒ 同一句「不在了」(玩家眼里它们都是「没了」);
 *   离玩家超过 `range`(含边界,默认与服务端 AOI 唤醒半径同值)⇒ 「太远了」,带实际距离与上限。
 * 纯函数:不修改入参;距离是到玩家的真实欧氏距离,与 `pickAttackTarget` 同口径。
 */
export function resolveSelection(
  sel: string | null,
  mobs: readonly { id: string; x: number; y: number; hp: number }[],
  bosses: readonly BossPlaceWire[],
  from: { x: number; y: number },
  range: number = BOSS_TARGET_RANGE,
): SelectionVerdict {
  if (sel === null) return { kind: 'none' };
  if (!Number.isFinite(from.x) || !Number.isFinite(from.y) || !Number.isFinite(range)) return { kind: 'none' };
  const name = targetLabelOf(sel);
  const gone: SelectionVerdict = { kind: 'drop', reason: `选中的「${name}」已经不在了,改打最近的目标` };
  let pos: { x: number; y: number } | undefined;
  if (sel.startsWith(BOSS_TARGET_PREFIX)) {
    const bossId = sel.slice(BOSS_TARGET_PREFIX.length);
    pos = bosses.find((b) => b.bossId === bossId);
  } else {
    const m = mobs.find((w) => w.id === sel);
    pos = m !== undefined && Number.isFinite(m.hp) && m.hp > 0 ? m : undefined;
  }
  if (pos === undefined || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return gone;
  const d = Math.hypot(pos.x - from.x, pos.y - from.y);
  if (d > range) {
    return { kind: 'drop', reason: `选中的「${name}」太远了(${d.toFixed(1)} 格,上限 ${range} 格),改打最近的目标` };
  }
  return { kind: 'keep', target: { id: sel, d, boss: sel.startsWith(BOSS_TARGET_PREFIX) } };
}

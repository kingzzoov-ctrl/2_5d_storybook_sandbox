/**
 * 居民狩猎的目标选择、预订与胜负(WS-FND-240):`NpcWorldPort.nearestMob` / `hunt` 的纯函数实现。
 *
 * ## 为什么单列一个文件
 * 内核(`npc_sim.ts`)只认端口的两个方法;「打哪一只」「谁订了哪一只」「谁赢」「战利品凭什么出货」
 * 都是世界侧的规矩,和内核的行为打分无关。这里只依赖一个很窄的读写口 `HuntRead`,
 * 在 node 里不用起世界就能判(`tests/WS-FND-240-resident-hunt.test.ts`)。写法照 `harvest_scan.ts`。
 *
 * ## 守恒怎么保证
 * 居民库存里的战利品只来自 `hunt`,而 `hunt` **只在世界真的把那只怪摘掉(`slayMob` 返回非 null)时**才出货;
 * 摘怪与出货是同一个调用的两面,所以同一只怪不会被打死两次、也不会摘了怪却没出货。
 * 输了 / 怪已经没了 / 玩家贴着 ⇒ 不叫世界摘怪,掉落为空。
 *
 * ## 胜负为什么是纯函数
 * 居民没有真实战斗模型(没有武器、没有伤害公式):不读随机数,只看「等级差」与「血量」,
 * 同样的输入永远同样的结果(读档 / 回放对得上)。数值是取舍,不是手册规定:见各常量的注释。
 *
 * ## 猎物(`isResidentPrey`)
 * 只打「敌对 / 淘气且有经验」的怪。可驯养的(玩家要拿来驯服)、坐骑、打不死的、宝箱怪、精英一律不碰;
 * 零经验的不打(经验是打它的理由)。Boss 不在怪宿主里(见 `bosses/runtime.ts`),本来就够不着。
 *
 * ## 预订表
 * 内核的端口不带「谁在问」,所以世界侧(`npc_live.ts`)按问话点反查居民 id 再交给这里。
 * 挑中即预订:每位居民至多持有 1 只,同一只至多被 1 位居民持有;打完 / 放弃(进了 `exclude`)/
 * 怪没了 / 玩家走近 / 超时都会释放。同一居民再问,只要原目标还合格就仍给原目标
 * (内核每 0.5 秒就问一次,目标不能每次问都换),且**不续期**:到期点只在新挑中时定下。
 * 内核在「威胁探测」与「到达复核」时传的 `exclude` 是 `undefined`,同样走这条路:
 * 威胁探测也会订一只(最多占 `HUNT_RESERVE_MS`),这是已知的小浪费,不值得为它多开一套口径。
 */
import { MobBehavior } from '../../../shared/types/entities.ts';
import type { ItemStack } from './livingworld_types.ts';

/**
 * 预订时长(毫秒)。一趟狩猎是走过去(最远 24 格 ÷ 2.4 格/秒 ≈ 10 秒)再停 1.5 秒;
 * 30 秒盖得住一趟加一次重试,更久只会让「挑了却没去」的居民白占一只怪。与采集预订同值。
 */
export const HUNT_RESERVE_MS = 30_000;

/**
 * 玩家身边这么多格以内的怪,居民不抢(格)。与营地刷怪避让玩家的距离(`CAMP_SPAWN_MIN_PLAYER_DIST`)同一个数:
 * 玩家眼皮底下的怪是留给玩家打的,居民在人群边缘才动手。判据钉着字面量 10。
 */
export const HUNT_PLAYER_KEEPOUT = 10;

/**
 * 有效等级差(居民 − 怪 − 血量罚)低于 −这个数就算输。与内核放行线 `NPC_HUNT_MAX_LEVEL_GAP`(2)同一个数:
 * 内核只放行「比自己高不超过 2 级」的怪,血量健康时这些怪居民都打得赢;受伤时赢面缩小。
 */
export const HUNT_WIN_EDGE_LEVELS = 2;

/** 血量比低于它,有效等级差再扣 `HUNT_HP_PENALTY_LEVELS` 级(带伤上阵打不过同等的怪)。 */
export const HUNT_HP_PENALTY_BELOW = 0.75;
export const HUNT_HP_PENALTY_LEVELS = 2;

/** 赢了也要掉的底噪血量(比例)。 */
export const HUNT_LOSS_BASE = 0.05;
/** 赢的时候怪每比居民高一级,多掉这么多(比例):赢得越吃力掉得越多。 */
export const HUNT_LOSS_PER_LEVEL = 0.07;
/** 输了固定掉的血量(比例)。 */
export const HUNT_LOSS_ON_DEFEAT = 0.4;

/**
 * 居民拿怪经验的份额。怪是替玩家留的:居民成长不该比玩家打同一只怪更快,取一半、向下取整。
 * (没有手册依据,是取舍。)
 */
export const HUNT_XP_SHARE = 0.5;

/** 世界回答「这只怪是什么样」:坐标口径 = 世界口径(格心),不做半格换算。 */
export interface HuntMobView {
  mobId: string;
  x: number;
  y: number;
  level: number;
  behavior: MobBehavior;
  exp: number;
}

/** 世界侧的狩猎读写口。`slayMob` 是怪的生死与战利品的**唯一**出口,守恒由世界保证。 */
export interface HuntRead {
  /** 以 (x, y) 为心、`maxDist`(含边界)以内**活着**的怪。 */
  mobsWithin(x: number, y: number, maxDist: number): readonly HuntMobView[];
  /** 这一只(活着才有);死了 / 没有 ⇒ `null`。 */
  mobOf(mobId: string): HuntMobView | null;
  /**
   * 把这只怪摘掉并交出战利品与怪的经验;已死 / 不存在 ⇒ `null`。
   * 不给玩家发经验、不在地上落东西:战利品只进居民库存。
   */
  slayMob(mobId: string): { drops: ItemStack[]; exp: number } | null;
  players(): readonly { x: number; y: number }[];
}

export interface HuntTarget {
  mobKey: string;
  x: number;
  y: number;
  level: number;
  /** Private scanner observation only on the exact native pursuit request. */
  originalHold?: Readonly<{ untilMs: number; retained: boolean; lease: object; incumbent?: string }>;
}

export interface HuntReservation {
  mobKey: string;
  owner: string;
  untilMs: number;
}

export interface HuntResult {
  won: boolean;
  drops: ItemStack[];
  xp: number;
  hpLossRatio: number;
}

/** Internal selected native evidence, not an owner supplied by a player. */
export type OriginalIncumbentHuntHold = Readonly<{ incumbent: string; untilMs: number; lease: object }>;
export type OriginalIncumbentHuntSelection =
  | Readonly<{ kind: 'incumbent'; incumbent: string }>
  | Readonly<{ kind: 'legacy' }>;
export type OriginalIncumbentHuntContact =
  | { kind: 'no-current-reservation' }
  | { kind: 'checked'; target: HuntTarget | null };

export interface HuntScanner {
  nearest(
    owner: string, x: number, y: number, maxDist: number, exclude: readonly string[] | undefined, nowMs: number,
    observeOwnHold?: true, selection?: OriginalIncumbentHuntSelection,
  ): HuntTarget | null;
  /** Existing marked hold only: no expiry cleanup, new target, or renewal. */
  currentOwnedTarget(owner: string, mobKey: string, x: number, y: number, maxDist: number, nowMs: number,
    original: OriginalIncumbentHuntHold): OriginalIncumbentHuntContact;
  hunt(mobKey: string, npcLevel: number, hpRatio: number): HuntResult;
  reservations(): HuntReservation[];
}

/**
 * 一场战斗的胜负与居民掉血(比例)。纯函数、不读随机数。
 * 有效等级差 = 居民 − 怪 − (血量 < 0.75 ? 2 : 0);低于 −2 输。任何一个入参不是有限数 ⇒ 算输(不拿坏数赌赢)。
 */
export function huntOutcome(npcLevel: number, hpRatio: number, mobLevel: number): { won: boolean; hpLossRatio: number } {
  if (!Number.isFinite(npcLevel) || !Number.isFinite(hpRatio) || !Number.isFinite(mobLevel)) {
    return { won: false, hpLossRatio: HUNT_LOSS_ON_DEFEAT };
  }
  const hp = Math.min(1, Math.max(0, hpRatio));
  const effective = npcLevel - mobLevel - (hp < HUNT_HP_PENALTY_BELOW ? HUNT_HP_PENALTY_LEVELS : 0);
  if (effective < -HUNT_WIN_EDGE_LEVELS) return { won: false, hpLossRatio: HUNT_LOSS_ON_DEFEAT };
  const loss = HUNT_LOSS_BASE + Math.max(0, mobLevel - npcLevel) * HUNT_LOSS_PER_LEVEL;
  return { won: true, hpLossRatio: Math.min(1, loss) };
}

/** 居民肯打的怪:敌对 / 淘气且有经验(见文件头「猎物」)。 */
export function isResidentPrey(behavior: MobBehavior, exp: number): boolean {
  if (behavior !== MobBehavior.HOSTILE && behavior !== MobBehavior.MISCHIEVOUS) return false;
  return Number.isFinite(exp) && exp > 0;
}

const noFight = (): HuntResult => ({ won: false, drops: [], xp: 0, hpLossRatio: 0 });

export function createHuntScanner(read: HuntRead): HuntScanner {
  type Held = { mobKey: string; untilMs: number; incumbent?: string };
  const held = new Map<string, Held>();

  const nearAnyPlayer = (v: HuntMobView, players: readonly { x: number; y: number }[]): boolean =>
    players.some((p) => Math.hypot(p.x - v.x, p.y - v.y) < HUNT_PLAYER_KEEPOUT);

  const targetOf = (v: HuntMobView): HuntTarget => ({ mobKey: v.mobId, x: v.x, y: v.y, level: v.level });
  const leaseMarks = new WeakMap<object, object>();
  function targetWithHold(v: HuntMobView, hold: Held, retained: boolean, observe?: true): HuntTarget {
    const base = targetOf(v);
    if (observe !== true) return base;
    let lease = leaseMarks.get(hold);
    if (lease === undefined) {
      lease = Object.freeze({});
      leaseMarks.set(hold, lease);
    }
    // A same-time release and new lease cannot copy this original reservation identity.
    return { ...base, originalHold: Object.freeze({ untilMs: hold.untilMs, retained, lease,
      ...(hold.incumbent === undefined ? {} : { incumbent: hold.incumbent }) }) };
  }

  return {
    nearest(owner, x, y, maxDist, exclude, nowMs, observeOwnHold, selection) {
      for (const [who, h] of held) if (h.untilMs <= nowMs) held.delete(who);
      const skip = new Set(exclude ?? []);
      const players = read.players();
      const ok = (v: HuntMobView): boolean =>
        isResidentPrey(v.behavior, v.exp)
        && !skip.has(v.mobId)
        && Math.hypot(v.x - x, v.y - y) <= maxDist
        && !nearAnyPlayer(v, players);

      const incumbent = observeOwnHold === true && selection?.kind === 'incumbent' ? selection.incumbent : undefined;
      let mine = held.get(owner);
      if (mine !== undefined &&
          (incumbent !== undefined && mine.incumbent !== incumbent ||
           selection?.kind === 'legacy' && mine.incumbent !== undefined)) {
        // Only this visible seat's previous hold. A live heir must choose
        // through the normal scan, not inherit its predecessor's lease.
        // A confirmed legacy seat retains old unmarked holds, not this ticket.
        held.delete(owner);
        mine = undefined;
      }
      if (mine !== undefined) {
        const v = read.mobOf(mine.mobKey);
        if (v !== null && ok(v)) return targetWithHold(v, mine, true, observeOwnHold);
        held.delete(owner);
      }

      const taken = new Set<string>();
      for (const h of held.values()) taken.add(h.mobKey);
      let best: HuntMobView | null = null;
      let bestD = Infinity;
      for (const v of read.mobsWithin(x, y, maxDist)) {
        if (taken.has(v.mobId) || !ok(v)) continue;
        const d = Math.hypot(v.x - x, v.y - y);
        /* 平手取 id 字典序小的:同一份世界同一个问话点,答案不依赖 `mobsWithin` 的遍历顺序。 */
        if (d < bestD || (d === bestD && best !== null && v.mobId < best.mobId)) {
          best = v;
          bestD = d;
        }
      }
      if (best === null) return null;
      const next: Held = { mobKey: best.mobId, untilMs: nowMs + HUNT_RESERVE_MS,
        ...(incumbent === undefined ? {} : { incumbent }) };
      held.set(owner, next);
      return targetWithHold(best, next, false, observeOwnHold);
    },

    currentOwnedTarget(owner, mobKey, x, y, maxDist, nowMs, original) {
      const mine = held.get(owner);
      const current = () => mine !== undefined && held.get(owner) === mine && mine.mobKey === mobKey &&
        mine.incumbent === original.incumbent && mine.untilMs === original.untilMs &&
        Number.isSafeInteger(nowMs) && nowMs < mine.untilMs && leaseMarks.get(mine) === original.lease;
      if (!current()) return { kind: 'no-current-reservation' };
      const v = read.mobOf(mobKey);
      const players = read.players();
      const valid = v !== null && v.mobId === mobKey && isResidentPrey(v.behavior, v.exp) &&
        Math.hypot(v.x-x,v.y-y) <= maxDist && !nearAnyPlayer(v,players);
      if (!current()) return { kind: 'no-current-reservation' };
      return { kind: 'checked', target: valid && v !== null ? targetOf(v) : null };
    },

    hunt(mobKey, npcLevel, hpRatio) {
      const v = read.mobOf(mobKey);
      if (v === null || !isResidentPrey(v.behavior, v.exp) || nearAnyPlayer(v, read.players())) return noFight();
      const out = huntOutcome(npcLevel, hpRatio, v.level);
      /* 真打了(无论输赢)就释放这只怪上的预订:赢了它没了;输了它还在,下一位该有机会挑它。 */
      for (const [who, h] of held) if (h.mobKey === mobKey) held.delete(who);
      if (!out.won) return { won: false, drops: [], xp: 0, hpLossRatio: out.hpLossRatio };
      const slain = read.slayMob(mobKey);
      if (slain === null) return noFight();
      const xp = Number.isFinite(slain.exp) ? Math.max(0, Math.floor(slain.exp * HUNT_XP_SHARE)) : 0;
      return { won: true, drops: slain.drops.map((d) => ({ ...d })), xp, hpLossRatio: out.hpLossRatio };
    },

    reservations() {
      return [...held.entries()]
        .map(([owner, h]) => ({ mobKey: h.mobKey, owner, untilMs: h.untilMs }))
        .sort((a, b) => (a.mobKey < b.mobKey ? -1 : a.mobKey > b.mobKey ? 1 : 0));
    },
  };
}

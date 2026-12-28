/**
 * 居民采集的目标选择与出货(WS-FND-232):`NpcWorldPort.nearestResource` / `harvest` 的纯函数实现。
 *
 * ## 为什么单列一个文件
 * 内核(`npc_sim.ts`)只认端口的两个方法;「挑哪一格」「谁预订了哪一格」「出货凭什么」
 * 都是世界侧的规矩,和内核的行为打分无关。这里只依赖一个很窄的读口 `HarvestRead`,
 * 在 node 里不用起世界就能判(`tests/WS-FND-232-resident-harvest.test.ts`)。
 *
 * ## 守恒怎么保证
 * 居民库存里的采集物只来自 `harvest`,而 `harvest` **只在世界真的把那一格拆掉(`ok`)时**才出货;
 * 物品 id 取世界回执里实际拆下的那件、件数固定 1(与 `breakBlock` 一次只产出 1 件同一口径)。
 * 失败 / 空格 / 已被采走 ⇒ `null`,不凭空给物品;同一格不会被采两次(采完格子就空了)。
 * 世界侧采集**不带 actorId**:不发主线事件、不落地面掉落物、不碰任何玩家背包。
 *
 * ## 候选格(每一条在判据里都有牙)
 * 1 原生且可采的自然资源(读口 `resourceAt` 对「非原生」一律回 0 ⇒ 玩家 / 居民造的物件不采);
 * 2 id 在 101..130,且不是稀有物、不是要镐 / 铲才能采的资源、是「房间中性」值
 *   (`build/rooms.ts#isRoomNeutralObj`:居民采集 / 再生每秒约 1.7 次地形写入,
 *   必须不让房间识别整图重扫,见 WS-FND-229);
 * 3 站得到旁边:四邻至少一格不挡(被围死的树 / 草走不到);
 * 4 不在新手保护圈内(`HARVEST_KEEPOUT_RADIUS`)。
 *
 * ## 预订表
 * 内核的端口不带「谁在问」,所以世界侧(`npc_live.ts`)按问话点反查居民 id 再交给这里。
 * 挑中即预订:每位居民至多持有 1 格,同一格至多被 1 人持有;采完 / 放弃(进了 `exclude`)/
 * 走远(原目标超出查询半径)/ 超时都会释放。同一居民再问,只要原目标还合格就仍给原目标
 * (内核每 0.5 秒就问一次,目标不能每次问都换,否则永远走不到),且**不续期**:
 * 到期点只在新挑中时定下,否则一个永远不去采的居民会把那一格占到天荒地老。
 */
import { isRoomNeutralObj } from '../build/rooms.ts';
import type { ItemStack } from './livingworld_types.ts';

/**
 * 新手资源保护半径(格,以镇心为圆心;圈内的资源居民一律不采)。
 *
 * 为什么要有:出生点附近是玩家第一分钟要砍的树,居民 8Hz 地砍会把它们砍光。
 * 为什么是 29:在真主世界(`assemble({ overworld: true })`)里,对每位居民量「`NPC_GATHER_RANGE`(24)
 * 以内、保护圈之外的可采格数」(以居民出生点为心),镇内 6 位居民的最小池:
 *
 * ```text
 * 半径(镇心为圆心)   40   32   30   29   28   24   20   16   12
 * 最小池(格)          0    0    0    1    1    2    2    2    2
 * ```
 *
 * 40 是镇半径 `townSafeRadius`:镇内 5 位居民的池全是 0(居民等于没接线);
 * 能让每位居民池非空的最大半径是 29(此时镇长 1 格、木匠 1 格、厨师 1 格、商人 1 格);
 * 30 起木匠和镇长的池归零。镇心离出生点 4.5 格,所以出生点周围至少 24.5 格内的树不会被居民采。
 * 逐居民的完整量表见汇报与 `tests/WS-FND-232-resident-harvest.test.ts` 的 FND232-17。
 */
export const HARVEST_KEEPOUT_RADIUS = 29;

/**
 * 预订时长(毫秒)。内核的单次行为上限是 60 秒(`NPC_BEHAVIOR_TIMEOUT_MS`),但一趟采集是
 * 走过去(最远 24 格 ÷ 2.4 格/秒 ≈ 10 秒)再停 0.6 秒,30 秒盖得住一趟加一次重试;
 * 更久只会让「挑了却没去」的居民白占资源。
 */
export const HARVEST_RESERVE_MS = 30_000;

/**
 * 稀有物:主世界里总量不超过 100 的 11 种(逐格数出来的:109:51 110:75 111:6 113:43 114:9
 * 115:7 117:54 120:84 127:88 128:40 130:38)。居民不采,留给玩家;判据把这张清单与
 * 主世界实际总量对账,世界生成改了会红。
 */
export const HARVEST_RARE_IDS: ReadonlySet<number> = new Set([109, 110, 111, 113, 114, 115, 117, 120, 127, 128, 130]);

/**
 * 要镐 / 铲才能采的资源:取自玩家采集的工具门槛表(`net/actions/gather.ts#GATHER_TOOL_RULES`)
 * 里除「斧」以外的两类(镐 109..116、铲 107);居民没有工具,不碰它们。
 * 树(101..105)虽然玩家要斧,但居民就是来砍树的 ⇒ 不排除(待拍板项,见汇报)。
 * 这里不 import `net/actions/gather.ts`:世界层不依赖网络动作层(会成反向依赖);
 * 判据与那张门槛表对账,表漂了会红。
 */
export const HARVEST_TOOL_GATED_IDS: ReadonlySet<number> = new Set([107, 109, 110, 111, 112, 113, 114, 115, 116]);

/** 可采 id 全集:101..130 去掉稀有物与要工具的,且必须是房间中性值。启动时算一次。 */
const HARVESTABLE: ReadonlySet<number> = new Set(
  Array.from({ length: 30 }, (_, i) => 101 + i)
    .filter((id) => !HARVEST_RARE_IDS.has(id) && !HARVEST_TOOL_GATED_IDS.has(id) && isRoomNeutralObj(id)),
);

/** 资源点 id 的唯一写法:`"x,y"`,非负整数、不带前导零、不带空白 ⇒ 乱写的 id 在这里就被挡下。 */
const CELL_ID = /^(0|[1-9]\d{0,5}),(0|[1-9]\d{0,5})$/;

/** 世界要提供的读口 / 写口(`WorldSim.npcLiveWorld()` 的采集部分)。坐标都是整数格坐标。 */
export interface HarvestRead {
  mapSize(): number;
  townCenter(): { x: number; y: number };
  /** 走不过去(墙 / 水 / 实心物件);**图外必须回 true**。 */
  blocked(x: number, y: number): boolean;
  /** 这一格上「原生的自然资源」的 obj id;空格 / 非原生(玩家或居民造的)一律 0。 */
  resourceAt(x: number, y: number, protectKnownPlaced?: true): number;
  /** 拆掉这一格;`ok` 是唯一出货凭据,`objId` 是实际拆下的那件。 */
  harvestCell(x: number, y: number, protectKnownPlaced?: true): { ok: true; objId: number } | { ok: false; reason?: string };
}

type HeldLossReason = 'native-resource-gone' | 'all-approaches-blocked';

export interface HarvestTarget {
  resourceId: string;
  /** 格心(`x + 0.5`):与内核的格心口径一致,内核验货要求它在图内且在查询半径内。 */
  x: number;
  y: number;
  /** 仅在同次给同一人另订一格时，附上原有效预约的实际消失或进路全挡证据。 */
  lostHeld?: { resourceId: string; reason: HeldLossReason };
}

export interface HarvestReservation {
  resourceId: string;
  owner: string;
  untilMs: number;
}

export type HarvestSettlement =
  | { kind: 'no-current-reservation' }
  | { kind: 'attempted'; item: ItemStack | null };

export interface HarvestScanner {
  /** 挑最近的合格格并预订;已持有且仍合格的目标原样返回(不续期)。 */
  nearest(
    owner: string, x: number, y: number, maxDist: number, exclude: readonly string[], nowMs: number,
    watchOwnedResourceId?: string, originalSeat?: string, protectKnownPlaced?: true,
  ): HarvestTarget | null;
  /** 出货:世界真拆掉了才给,否则 `null`。 */
  harvest(resourceId: string, protectKnownPlaced?: true): ItemStack | null;
  /** The original ordinary seat must currently hold exactly this actual cell. */
  harvestCurrent(owner: string, resourceId: string, nowMs: number, originalSeat: string, protectKnownPlaced?: true): HarvestSettlement;
  /** Read only: exact live ticket and still qualifying original cell. Never
   * expires, creates, transfers or releases anybody's reservation. */
  hasCurrentOriginalReservation?(owner: string, resourceId: string, nowMs: number, originalSeat: string): boolean;
  /** 以 (x, y) 为心、`maxDist` 以内的合格格数(不看预订):量保护半径用。 */
  poolSize(x: number, y: number, maxDist: number): number;
  /** 当前预订表(按 (y, x) 排序的副本)。 */
  reservations(): HarvestReservation[];
}

interface Held {
  cx: number;
  cy: number;
  untilMs: number;
  originalSeat?: string;
}

const idOf = (cx: number, cy: number): string => `${cx},${cy}`;

export function createHarvestScanner(read: HarvestRead, opts: { keepoutRadius?: number } = {}): HarvestScanner {
  const keepout = opts.keepoutRadius ?? HARVEST_KEEPOUT_RADIUS;
  /** 居民 → 他持有的那一格。 */
  const held = new Map<string, Held>();

  /** 这一格合格就返回它的 obj id,否则 0。代价由低到高排:空格是绝大多数,先挡。 */
  function candidateObj(
    cx: number, cy: number, town: { x: number; y: number }, watch?: { reason?: HeldLossReason }, protectKnownPlaced?: true,
  ): number {
    const n = read.mapSize();
    if (cx < 0 || cy < 0 || cx >= n || cy >= n) return 0;
    const obj = protectKnownPlaced===true?read.resourceAt(cx,cy,true):read.resourceAt(cx, cy);
    if (!HARVESTABLE.has(obj)) {
      if (watch !== undefined && obj === 0) watch.reason = 'native-resource-gone';
      return 0;
    }
    if (Math.hypot(cx + 0.5 - town.x, cy + 0.5 - town.y) < keepout) return 0;
    const reachable = !read.blocked(cx + 1, cy) || !read.blocked(cx - 1, cy)
      || !read.blocked(cx, cy + 1) || !read.blocked(cx, cy - 1);
    if (watch !== undefined && !reachable) watch.reason = 'all-approaches-blocked';
    return reachable ? obj : 0;
  }

  /** 逐格扫以 (x, y) 为心的外接方块,行优先 ⇒ 距离平手时 (y, x) 小者先到。 */
  function scan(x: number, y: number, maxDist: number, visit: (cx: number, cy: number, d: number) => void): void {
    const n = read.mapSize();
    const y0 = Math.max(0, Math.floor(y - maxDist));
    const y1 = Math.min(n - 1, Math.floor(y + maxDist));
    const x0 = Math.max(0, Math.floor(x - maxDist));
    const x1 = Math.min(n - 1, Math.floor(x + maxDist));
    for (let cy = y0; cy <= y1; cy += 1) {
      for (let cx = x0; cx <= x1; cx += 1) {
        const d = Math.hypot(cx + 0.5 - x, cy + 0.5 - y);
        if (d <= maxDist) visit(cx, cy, d);
      }
    }
  }

  function takeResource(resourceId: string, protectKnownPlaced?: true): ItemStack | null {
      const m = CELL_ID.exec(resourceId);
      if (m === null) return null;
      const cx = Number(m[1]);
      const cy = Number(m[2]);
      if (candidateObj(cx, cy, read.townCenter(),undefined,protectKnownPlaced) === 0) return null;
      const r = protectKnownPlaced===true?read.harvestCell(cx,cy,true):read.harvestCell(cx, cy);
      if (!r.ok) return null;
      for (const [who, h] of held) if (h.cx === cx && h.cy === cy) held.delete(who);
      return { itemId: r.objId, count: 1 };
  }

  return {
    nearest(owner, x, y, maxDist, exclude, nowMs, watchOwnedResourceId, originalSeat, protectKnownPlaced) {
      for (const [who, h] of held) if (h.untilMs <= nowMs) held.delete(who);
      const town = read.townCenter();
      const skip = new Set(exclude);

      let mine = held.get(owner);
      if (originalSeat !== undefined && mine !== undefined && mine.originalSeat !== originalSeat) {
        // The same seat can have another incumbent. The old reservation is
        // not the next person's, and this is not proof the resource vanished.
        held.delete(owner);
        mine = undefined;
      }
      let lostHeld: HarvestTarget['lostHeld'];
      if (mine !== undefined) {
        const id = idOf(mine.cx, mine.cy);
        if (!skip.has(id) && Math.hypot(mine.cx + 0.5 - x, mine.cy + 0.5 - y) <= maxDist) {
          /* 到期、放弃和超半径均不是失物证据；只传这次本来就会做的判格结果。 */
          const watch: { reason?: HeldLossReason } | undefined = watchOwnedResourceId === id ? {} : undefined;
          if (candidateObj(mine.cx, mine.cy, town, watch, protectKnownPlaced) !== 0) {
            return { resourceId: id, x: mine.cx + 0.5, y: mine.cy + 0.5 };
          }
          if (watch?.reason !== undefined) lostHeld = { resourceId: id, reason: watch.reason };
        }
        held.delete(owner);
      }

      const taken = new Set<string>();
      for (const h of held.values()) taken.add(idOf(h.cx, h.cy));
      let best: { cx: number; cy: number } | null = null;
      let bestD = Infinity;
      scan(x, y, maxDist, (cx, cy, d) => {
        if (d >= bestD) return;
        const id = idOf(cx, cy);
        if (skip.has(id) || taken.has(id)) return;
        if (candidateObj(cx, cy, town,undefined,protectKnownPlaced) === 0) return;
        best = { cx, cy };
        bestD = d;
      });
      if (best === null) return null;
      const { cx, cy } = best as { cx: number; cy: number };
      held.set(owner, { cx, cy, untilMs: nowMs + HARVEST_RESERVE_MS,
        ...(originalSeat === undefined ? {} : { originalSeat }) });
      const next = { resourceId: idOf(cx, cy), x: cx + 0.5, y: cy + 0.5 };
      return lostHeld !== undefined && lostHeld.resourceId !== next.resourceId ? { ...next, lostHeld } : next;
    },

    harvest: takeResource,

    harvestCurrent(owner, resourceId, nowMs, originalSeat, protectKnownPlaced) {
      const mine = held.get(owner);
      if (mine === undefined || mine.originalSeat !== originalSeat || idOf(mine.cx, mine.cy) !== resourceId ||
          !Number.isFinite(nowMs) || mine.untilMs <= nowMs) return { kind: 'no-current-reservation' };
      return { kind: 'attempted', item: takeResource(resourceId,protectKnownPlaced) };
    },

    hasCurrentOriginalReservation(owner, resourceId, nowMs, originalSeat) {
      const mine = held.get(owner);
      return mine !== undefined && mine.originalSeat === originalSeat && idOf(mine.cx, mine.cy) === resourceId &&
        Number.isFinite(nowMs) && mine.untilMs > nowMs &&
        candidateObj(mine.cx, mine.cy, read.townCenter()) !== 0;
    },

    poolSize(x, y, maxDist) {
      const town = read.townCenter();
      let n = 0;
      scan(x, y, maxDist, (cx, cy) => {
        if (candidateObj(cx, cy, town) !== 0) n += 1;
      });
      return n;
    },

    reservations() {
      return [...held.entries()]
        .sort((a, b) => a[1].cy - b[1].cy || a[1].cx - b[1].cx)
        .map(([owner, h]) => ({ resourceId: idOf(h.cx, h.cy), owner, untilMs: h.untilMs }));
    },
  };
}

/**
 * WS-08 / 自动化物流:传送带 428、智能分拣 429、机械臂 430、自动采矿钻头 431。
 *
 * 全部机器跑在 **2Hz 低频帧** 上(`SLOW_TICK_HZ = 2`,即每帧 0.5s):
 *  - 传送带 428:1 格/秒 → 每 2 帧推 1 格;
 *  - 智能分拣 429:在传送带基础上按过滤物品 ID 分流到左/前/右三路;
 *  - 机械臂 430:抓取 → 摆动 → 投喂,单次循环 2.0s = 4 帧;
 *  - 采矿钻头 431:10 秒/块 → 20 帧产 1 块矿石。
 *
 * 本文件只依赖 `node:*` 与冻结层符号。
 */

import { SLOW_TICK_HZ } from '../../../shared/types/physics.ts';
import { WireColor } from '../../../shared/types/tile.ts';

export { SLOW_TICK_HZ };

/** 物流帧率 = 2Hz。 */
export const LOGISTICS_HZ = SLOW_TICK_HZ;
/** 每帧秒数 = 0.5s。 */
export const LOGISTICS_FRAME_SECONDS = 1 / LOGISTICS_HZ;

/** 把「秒」换算成 2Hz 帧数(向上取整,最小 1)。 */
export function ticksFor(seconds: number): number {
  return Math.max(1, Math.ceil(seconds * LOGISTICS_HZ - 1e-9));
}

/** 传送带速度:1 格/秒。 */
export const CONVEYOR_CELLS_PER_SECOND = 1;
/** 传送带每帧推进的格数 = 0.5。 */
export const CONVEYOR_CELLS_PER_TICK = CONVEYOR_CELLS_PER_SECOND / LOGISTICS_HZ;
/** 走满 1 格所需帧数 = 2。 */
export const CONVEYOR_TICKS_PER_CELL = (CONVEYOR_CELLS_PER_SECOND as number) === 0
  ? Number.POSITIVE_INFINITY
  : LOGISTICS_HZ / CONVEYOR_CELLS_PER_SECOND;

/** 机械臂单次循环时长(秒)与帧数。 */
export const ARM_CYCLE_SECONDS = 2.0;
export const ARM_CYCLE_TICKS = ARM_CYCLE_SECONDS * LOGISTICS_HZ;
/** 机械臂抓取半径(格)。 */
export const ARM_REACH = 3;
/** 机械臂每次搬运件数。 */
export const ARM_BATCH = 1;

/** 采矿钻头周期:10 秒/块 → 20 帧。 */
export const DRILL_PERIOD_SECONDS = 10;
export const DRILL_PERIOD_TICKS = DRILL_PERIOD_SECONDS * LOGISTICS_HZ;
/** 钻头取矿半径(格)。 */
export const DRILL_REACH = 1;

/** 机械臂可投喂的目标设备 ID。 */
export const ARM_TARGETS: readonly number[] = Object.freeze([503, 506, 508, 536, 425, 429, 437]);

export const ItemStack = {
  EMPTY: 'EMPTY',
} as const;

export interface Stack {
  id: number;
  count: number;
}

/** 方向:0=北 1=东 2=南 3=西(与 `faceDir()` 一致)。 */
export const DIR_DX: readonly number[] = [0, 1, 0, -1];
export const DIR_DY: readonly number[] = [-1, 0, 1, 0];
/** 相对朝向的左/前/右偏移:左 = 朝向 −90°。 */
export function sideOffset(dir: number, side: number): { dx: number; dy: number } {
  const d = (((dir | 0) + side) % 4 + 4) % 4;
  return { dx: DIR_DX[d], dy: DIR_DY[d] };
}

/* ══════════════════════════ 428 定向物流传送带 ══════════════════════════ */

export interface ConveyorState {
  /** 0..1 的格内进度 */
  progress: number;
  /** 朝向(货物前进方向) */
  dir: number;
  /** 承载的货 */
  item: Stack | null;
  /** 累计搬运格数(统计用) */
  movedCells: number;
}

export function createConveyorState(dir = 1): ConveyorState {
  return { progress: 0, dir, item: null, movedCells: 0 };
}

export interface ConveyorStepResult {
  /** 本帧是否推进了 1 格 */
  moved: boolean;
  /** 货物离开本格的去向 */
  exit: { dx: number; dy: number; item: Stack } | null;
  /** 本格当前是否仍载货 */
  stillLoaded: boolean;
  /** 进度(0..1) */
  progress: number;
}

/**
 * 传送带推进一帧。
 * 规则:载货则 `progress += 0.5`;累计 ≥1 时货物移向下一格并 `progress -= 1`。
 * 因此在 2Hz 下 **恰好 2 帧 1 格 = 1 格/秒**。
 *
 * 复杂度 O(1)。
 */
export function stepConveyor(state: ConveyorState, running: boolean): ConveyorStepResult {
  if (!running || !state.item) {
    return { moved: false, exit: null, stillLoaded: state.item !== null, progress: state.progress };
  }
  state.progress += CONVEYOR_CELLS_PER_TICK;
  if (state.progress + 1e-9 < 1) {
    return { moved: false, exit: null, stillLoaded: true, progress: state.progress };
  }
  state.progress -= 1;
  if (state.progress < 0) state.progress = 0;
  const item = state.item;
  const dir = state.dir;
  state.item = null;
  state.movedCells += 1;
  return {
    moved: true,
    exit: { dx: DIR_DX[dir], dy: DIR_DY[dir], item },
    stillLoaded: false,
    progress: state.progress,
  };
}

/** 把货物放到传送带上(空带才接收)。 */
export function loadConveyor(state: ConveyorState, item: Stack): boolean {
  if (state.item) return false;
  state.item = { id: item.id | 0, count: Math.max(1, item.count | 0) };
  state.progress = 0;
  return true;
}

/* ══════════════════════════ 429 智能分拣交叉带 ══════════════════════════ */

/** 三条出路:左转 / 直行 / 右转。 */
export const SorterRoute = { LEFT: 'LEFT', FORWARD: 'FORWARD', RIGHT: 'RIGHT' } as const;
export type SorterRoute = (typeof SorterRoute)[keyof typeof SorterRoute];

/** 侧向偏移:LEFT = dir−1,RIGHT = dir+1。 */
export const ROUTE_SIDE: Record<SorterRoute, number> = { LEFT: -1, FORWARD: 0, RIGHT: 1 };

export interface SorterState {
  conveyor: ConveyorState;
  /**
   * 老口径:过滤物品 ID 白名单(命中 → `matchRoute`;见 `pickRoute`)。
   *
   * 只在**没有** 429 过滤表(`lanes` 空/缺省)时生效 —— 那一形态对应
   * 组件参数 `filterId`(单件 + 直行),不是房间侧的 `SortFilter` 表。
   */
  filterIds: number[];
  /**
   * **429 过滤表**(世界侧那张规则表在本分拣器上的投影;空/缺省 = 走老口径)。
   *
   * ★ 第七轮 P1:`pickRoute` 现在读它 —— 「过滤规则真的改变搬运目标」。
   */
  lanes?: SorterLaneRule[];
  /** 未命中过滤的默认去向 */
  defaultRoute: SorterRoute;
  /** 命中过滤的去向 */
  matchRoute: SorterRoute;
  /** 按物品 ID 分流统计 */
  routed: Map<number, number>;
}

export function createSorterState(dir = 1, filterIds: readonly number[] = []): SorterState {
  return {
    conveyor: createConveyorState(dir),
    filterIds: filterIds.map((n) => n | 0),
    defaultRoute: SorterRoute.RIGHT,
    matchRoute: SorterRoute.FORWARD,
    routed: new Map(),
  };
}

/**
 * 一条 **429 过滤规则**(与 `server/src/systems/greenhouse.ts:SortFilter` **同形**:
 * `lane` 0 = 左 / 1 = 前 / 2 = 右,`itemIds` = 这一道收哪几件)。
 *
 * 为什么用结构化类型而不是 `import type { SortFilter }`:
 * `wiring/**` 与 `systems/**` 是两条并列的实现层,本文件只需要那个**形状**,
 * 不需要把 `systems` 拉进 `wiring` 的依赖边。判据(`tests/WS-FND-125`)钉两件事:
 * 两个形状逐字段兼容 + 道号↔三路的换算只有 `LANE_ROUTE` 一处。
 */
export interface SorterLaneRule {
  lane: number;
  itemIds: readonly number[];
}

/**
 * **道号 → 三路**的**唯一**换算表(429 的过滤规则用它决定货往哪走)。
 *
 * ```txt
 * 0 左  → LEFT     (dir − 1)
 * 1 前  → FORWARD  (dir    )
 * 2 右  → RIGHT    (dir + 1)
 * ```
 *
 * ⚠️ 这张表是 `greenhouse.ts:191` 那句「0 = 左 / 1 = 前 / 2 = 右,与
 * `wiring/logistics.ts` 的三路**同口径**」的落地处 —— 两处不再各自猜一套映射。
 * 表外的道号(负数 / 3+)不是「某一路的别名」,`routeOfLane` 返回 `null`
 * (分拣时退回 `defaultRoute`,不把未知道号猜成某一路)。
 */
export const LANE_ROUTE: Readonly<Record<number, SorterRoute>> = Object.freeze({
  0: SorterRoute.LEFT,
  1: SorterRoute.FORWARD,
  2: SorterRoute.RIGHT,
});

/** 道号 → 三路;表外道号 ⇒ `null`(不猜)。 */
export function routeOfLane(lane: number): SorterRoute | null {
  if (!Number.isInteger(lane)) return null;
  return LANE_ROUTE[lane] ?? null;
}

/**
 * 把世界侧的 429 过滤表**灌进**分拣器(单一事实源)。
 *
 * ★ 第七轮 P1(实测):`sortFilters`(世界侧 429 的规则表)与
 *   `SorterState.filterIds/matchRoute` 是**两套互不相通**的模型 ——
 *   前者只在收获时算一个道号,后者只在分拣时决定往哪拐,于是「设定过滤物品 ID
 *   ⇒ 自动分流」在搬运那一侧**从未生效**。
 *
 * 现在:`SorterState.lanes` 就是那张表的**投影**,`pickRoute` 读它;
 * `filterIds/matchRoute` 退化为**没有规则表时的老口径**(组件 `filterId` 参数),
 * 两种来源都收口到 `pickRoute` 一个判定点。
 *
 * `lane` 非有限数 ⇒ 丢弃这一条(与 `WorldSim.setSortFilters` 同一条纪律);
 * `itemIds` 去重并只留整数(非整数 id 不是「某件物品」)。
 *
 * @returns 生效的规则条数(`0` = 规则表为空 ⇒ `pickRoute` 走老口径)
 */
export function applySorterFilters(state: SorterState, filters: readonly SorterLaneRule[]): number {
  const out: SorterLaneRule[] = [];
  for (const f of filters) {
    if (!Number.isFinite(f.lane)) continue;
    const itemIds: number[] = [];
    for (const raw of f.itemIds) {
      const id = raw | 0;
      if (id === 0 || itemIds.includes(id)) continue;
      itemIds.push(id);
    }
    if (itemIds.length === 0) continue;
    out.push({ lane: Math.trunc(f.lane), itemIds });
  }
  state.lanes = out;
  return out.length;
}

/**
 * 判定某物品走哪条路(**唯一判定点**)。
 *
 * ```txt
 * 有 429 过滤表(state.lanes 非空) ⇒ 第一条命中规则的 lane → LANE_ROUTE
 *                                   一条都不命中 / 道号在表外 ⇒ defaultRoute
 * 没有过滤表                       ⇒ 老口径:filterIds 命中 ⇒ matchRoute
 * ```
 *
 * 「第一条命中」与 `greenhouse.ts:sortHarvest` 逐字同义:同一条带上的规则按
 * 安装顺序生效,后装的**不覆盖**先装的。
 */
export function pickRoute(state: SorterState, itemId: number): SorterRoute {
  const id = itemId | 0;
  const lanes = state.lanes;
  if (lanes !== undefined && lanes.length > 0) {
    for (const f of lanes) {
      if (!f.itemIds.includes(id)) continue;
      const route = routeOfLane(f.lane);
      if (route !== null) return route;
    }
    return state.defaultRoute;
  }
  return state.filterIds.includes(id) ? state.matchRoute : state.defaultRoute;
}

export interface SorterStepResult {
  moved: boolean;
  exit: { dx: number; dy: number; item: Stack; route: SorterRoute } | null;
  progress: number;
}

/**
 * 分拣器推进一帧:先按传送带节拍走格,走满一格时按过滤表选择出路。
 * 复杂度 O(|filter|) 每格,过滤表典型 ≤8,可用 Set 缓存降到 O(1)。
 */
export function stepSorter(state: SorterState, running: boolean): SorterStepResult {
  const itemId = state.conveyor.item?.id ?? 0;
  const route = itemId === 0 ? SorterRoute.FORWARD : pickRoute(state, itemId);
  const base = stepConveyor(state.conveyor, running);
  if (!base.moved || !base.exit) {
    return { moved: base.moved, exit: null, progress: base.progress };
  }
  const side = ROUTE_SIDE[route];
  const d = (((state.conveyor.dir + side) % 4) + 4) % 4;
  state.routed.set(base.exit.item.id, (state.routed.get(base.exit.item.id) ?? 0) + base.exit.item.count);
  return {
    moved: true,
    exit: { dx: DIR_DX[d], dy: DIR_DY[d], item: base.exit.item, route },
    progress: base.progress,
  };
}

/** 用过滤表把物品分流到左/前/右三路的静态映射(供 UI 预览)。 */
export function previewRouting(
  filterIds: readonly number[],
  candidates: readonly number[],
  dir = 1,
): { id: number; route: SorterRoute; dx: number; dy: number }[] {
  const st = createSorterState(dir, filterIds);
  return candidates.map((id) => {
    const route = pickRoute(st, id);
    const side = ROUTE_SIDE[route];
    const d = (((dir + side) % 4) + 4) % 4;
    return { id, route, dx: DIR_DX[d], dy: DIR_DY[d] };
  });
}

/* ══════════════════════════ 430 魔能抓取机械臂 ══════════════════════════ */

export const ArmPhase = {
  IDLE: 'IDLE',
  REACH: 'REACH',
  CARRY: 'CARRY',
  DEPOSIT: 'DEPOSIT',
} as const;
export type ArmPhase = (typeof ArmPhase)[keyof typeof ArmPhase];

export interface ArmState {
  phase: ArmPhase;
  /** 当前循环已过帧数 */
  elapsed: number;
  /** 抓在手上的货 */
  held: Stack | null;
  /** 投喂目标设备 ID(0 表示未指定,取最近合法目标) */
  targetDevice: number;
  /** 抓取半径 */
  reach: number;
  /** 累计投喂次数 */
  delivered: number;
  /** 空转次数(附近无货) */
  idleCycles: number;
}

export function createArmState(targetDevice = 0, reach = ARM_REACH): ArmState {
  return {
    phase: ArmPhase.IDLE,
    elapsed: 0,
    held: null,
    targetDevice: targetDevice | 0,
    reach,
    delivered: 0,
    idleCycles: 0,
  };
}

/** 机械臂视角的格子世界接口。 */
export interface ArmWorld {
  /** 取该格地面掉落物;取走时返回 Stack 并清空格子 */
  take(x: number, y: number): Stack | null;
  /** 往目标设备投喂;成功返回 true */
  feed(deviceId: number, x: number, y: number, item: Stack, rerouted?: boolean): boolean;
  /** 该格是否有指定设备 */
  deviceAt(x: number, y: number): number;
  /**
   * 把货**落到地面**(可选)。返回 `false` 表示该格收不下(越界/满了),
   * 此时调用方会退回原格而不是销毁。
   */
  drop?(x: number, y: number, item: Stack): boolean;
  /**
   * 世界侧的 **429 过滤表**(可选)。给了 ⇒ `tickLogistics` 每次 tick 把它灌进
   * 每一台分拣器(`applySorterFilters`),于是「设定过滤物品 ID」**真的改变
   * 搬运目标**;缺省(老宿主 / 测试桩)⇒ 分拣器沿用 `filterIds` 老口径。
   *
   * ★ 第七轮 P1:没有这一口时,分拣规则只在收获时算一个道号,搬运侧对它一无所知。
   */
  sortFilters?(): readonly SorterLaneRule[];
}

export interface ArmStepResult {
  phase: ArmPhase;
  /** 本帧新抓到的货 */
  grabbed: Stack | null;
  /** 本帧投喂成功的货 */
  fed: Stack | null;
  /** 是否开始了新循环 */
  newCycle: boolean;
}

/**
 * 机械臂推进一帧。单次循环 4 帧(2.0s):
 *   帧 0 → REACH:在 `reach` 半径内找掉落物或箱内物品;
 *   帧 1 → CARRY:抓在手上;
 *   帧 2 → DEPOSIT:找目标设备投喂;
 *   帧 3 → 回位(IDLE)。
 * 复杂度 O(reach²) 扫描,reach=3 时 49 格。
 */
export function stepArm(state: ArmState, world: ArmWorld, x: number, y: number, powered: boolean): ArmStepResult {
  const result: ArmStepResult = { phase: state.phase, grabbed: null, fed: null, newCycle: false };
  if (!powered) {
    if (state.phase !== ArmPhase.IDLE) {
      state.phase = ArmPhase.IDLE;
      state.elapsed = 0;
    }
    return result;
  }

  switch (state.phase) {
    case ArmPhase.IDLE: {
      state.elapsed = 0;
      state.phase = ArmPhase.REACH;
      result.newCycle = true;
      break;
    }
    case ArmPhase.REACH: {
      // A rejected delivery, or lost power during carry, leaves this same
      // stack in this arm. Retry it in order; do not take a second stack.
      if (state.held !== null) {
        state.phase = ArmPhase.CARRY;
        break;
      }
      let found: Stack | null = null;
      const r = Math.max(1, state.reach | 0);
      for (let dy = -r; dy <= r && !found; dy += 1) {
        for (let dx = -r; dx <= r && !found; dx += 1) {
          if (dx * dx + dy * dy > r * r) continue;
          found = world.take(x + dx, y + dy);
        }
      }
      if (found) {
        state.held = found;
        state.phase = ArmPhase.CARRY;
        result.grabbed = found;
      } else {
        /* 无货:回位并记一次空转 */
        state.idleCycles += 1;
        state.phase = ArmPhase.IDLE;
      }
      break;
    }
    case ArmPhase.CARRY: {
      state.phase = ArmPhase.DEPOSIT;
      break;
    }
    case ArmPhase.DEPOSIT: {
      if (state.held) {
        let fed = state.targetDevice !== 0 && world.feed(state.targetDevice, x, y, state.held);
        if (state.targetDevice === 0) {
          /* 按扫描序逐种问,直到有设备收下:排在前面的可能不收(如斗柜),不能挡住后面的。
             同一设备号只问一次,`feed` 只按设备号与臂的坐标找机器,再问也是同一个结果。 */
          const r = Math.max(1, state.reach | 0);
          const asked = new Set<number>();
          for (let dy = -r; dy <= r && !fed; dy += 1) {
            for (let dx = -r; dx <= r && !fed; dx += 1) {
              const d = world.deviceAt(x + dx, y + dy);
              if (!ARM_TARGETS.includes(d) || asked.has(d)) continue;
              asked.add(d);
              fed = world.feed(d, x, y, state.held, asked.size > 1); /* 第二台起算改投 */
            }
          }
        }
        if (fed) {
          result.fed = state.held;
          state.delivered += 1;
          state.held = null;
        }
      }
      state.phase = ArmPhase.IDLE;
      break;
    }
    default:
      state.phase = ArmPhase.IDLE;
      break;
  }
  state.elapsed += 1;
  result.phase = state.phase;
  return result;
}

/* ══════════════════════════ 431 自动采矿钻头机 ══════════════════════════ */

export interface DrillState {
  /** 已计帧数(0..DRILL_PERIOD_TICKS-1) */
  elapsed: number;
  /** 本机开采的矿脉物品 ID(0 = 无矿脉) */
  oreId: number;
  /** 累计产出块数 */
  produced: number;
  /** 累计宕机帧数(无风车动力) */
  stalledTicks: number;
  /** 待取走的成品 */
  buffer: Stack | null;
}

export function createDrillState(oreId = 0): DrillState {
  return { elapsed: 0, oreId: oreId | 0, produced: 0, stalledTicks: 0, buffer: null };
}

/** 风车动力网:绿线接通即视为有风。 */
export function drillPowered(graph: { liveAt(x: number, y: number, c: WireColor): boolean }, x: number, y: number): boolean {
  return graph.liveAt(x, y, WireColor.GREEN) || graph.liveAt(x + 1, y, WireColor.GREEN);
}

export interface DrillStepResult {
  produced: Stack | null;
  progress: number;
  stalled: boolean;
}

/**
 * 钻头推进一帧:有动力则累计,满 20 帧(10s)产 1 块矿。
 * 复杂度 O(1)。
 */
export function stepDrill(state: DrillState, powered: boolean): DrillStepResult {
  if (!powered) {
    state.stalledTicks += 1;
    return { produced: null, progress: state.elapsed / DRILL_PERIOD_TICKS, stalled: true };
  }
  if (state.oreId === 0) {
    return { produced: null, progress: 0, stalled: false };
  }
  state.elapsed += 1;
  if (state.elapsed < DRILL_PERIOD_TICKS) {
    return { produced: null, progress: state.elapsed / DRILL_PERIOD_TICKS, stalled: false };
  }
  state.elapsed = 0;
  state.produced += 1;
  const out: Stack = { id: state.oreId, count: 1 };
  if (state.buffer === null) state.buffer = out;
  else state.buffer.count += 1;
  return { produced: out, progress: 0, stalled: false };
}

/** 取走钻头缓冲的成品。 */
export function takeDrillBuffer(state: DrillState): Stack | null {
  const b = state.buffer;
  state.buffer = null;
  return b;
}

/* ══════════════════════════ 物流流水线编排 ══════════════════════════ */

export interface LogisticsLine {
  /** 流水线挂载的传送带节点(按 order 串联) */
  belts: { x: number; y: number; state: ConveyorState }[];
  /** 分拣机 */
  sorters: { x: number; y: number; state: SorterState }[];
  /** 机械臂 */
  arms: { x: number; y: number; state: ArmState }[];
  /** 钻头 */
  drills: { x: number; y: number; state: DrillState }[];
}

export interface LogisticsTickReport {
  beltMoves: number;
  sorterMoves: number;
  armGrabs: number;
  armFeeds: number;
  drillOres: number;
  /** 出货口的货成功交给了下游(带/分拣器/设备)。 */
  exitsDelivered: number;
  /** 出货口的货无处可去,已**落到地面**(不是销毁)。 */
  exitsDropped: number;
  /** 出货口的货下游堵住,已**退回原格待运**(不是销毁)。 */
  exitsHeld: number;
}

/**
 * 交付一个出货口(`exit`)的货 —— 这是本文件最容易漏的一步。
 *
 * ## 为什么必须有这个函数(真缺陷,不是重构)
 *
 * `stepConveyor` / `stepSorter` 在搬满一格时会把货放进返回值的 `exit`,
 * **同时把 `state.item` 清空**。也就是说:货的归属权在那一刻被**移交**给了调用方。
 *
 * 而 `tickLogistics` 原先只做 `if (r.moved) rep.beltMoves += 1;` ——
 * **完全丢弃 `exit`**。后果是货被搬离本格的一瞬间就从世界上消失:
 * 既不在带内,也不在地面,也不在任何设备里。实测(32 格世界):
 * ```
 * loadConveyorAt(5,5) 装 1 件 151 → 第 30 帧 movedCells=1,而地面为空、任何格都找不到 151
 * ```
 * 这类缺陷**不抛错、不影响既有断言** —— 因为唯一消费 `exit` 的是
 * `tests/WS-08.test.ts:1051` 的 `loadConveyor(st, r.exit!.item)`,
 * **测试自己补齐了编排层该做的事**,于是「测试全绿」掩盖了「生产丢货」。
 *
 * ## 交付顺序(不可颠倒)
 *
 * 1. 下游是传送带/分拣器 ⇒ 交给它(只有它能接住才交付)
 * 2. 目标格有设备 ⇒ 投喂
 * 3. 兜底 ⇒ **落地**
 * 4. 落地也没有(宿主未实现 `drop`)⇒ **退回原格**,绝不清空
 *
 * ## 为什么「退回原格」而不是「直接落地」
 *
 * 传送带只有 1 个承载位,下游堵住是**常态**(不是异常)。此时把货挤到地面
 * 会让「生产线上堵车」变成「地上撒一地货」—— 行为看着像在工作,实际是错的。
 * 退回原格 = 「原地等下一帧再试」,与真实流水线一致。
 */
function deliverExit(
  line: LogisticsLine,
  world: ArmWorld,
  fromX: number,
  fromY: number,
  dx: number,
  dy: number,
  item: Stack,
): 'delivered' | 'dropped' | 'held' {
  const tx = fromX + dx;
  const ty = fromY + dy;

  /* 1) 下游是传送带(或分拣器的带体):交给它。空带才收。 */
  for (const b of line.belts) {
    if (b.x === tx && b.y === ty) {
      return loadConveyor(b.state, item) ? 'delivered' : 'held';
    }
  }
  for (const s of line.sorters) {
    if (s.x === tx && s.y === ty) {
      return loadConveyor(s.state.conveyor, item) ? 'delivered' : 'held';
    }
  }

  /* 2) 目标格有设备:投喂。坐标传**目标格**,让宿主按自己的半径找设备。 */
  const dev = world.deviceAt(tx, ty);
  if (dev !== 0 && world.feed(dev, tx, ty, item)) return 'delivered';

  /* 3) 兜底:落地。货必须存在于世界的某个位置。 */
  if (world.drop && world.drop(tx, ty, item)) return 'dropped';

  /* 4) 这一格放不下 ⇒ 退回原格待运。 */
  return 'held';
}

/**
 * 一次物流 tick:按「钻头产矿 → 传送带走格 → 分拣分流 → 机械臂投喂」的顺序串行执行,
 * 保证同一帧内货物只被搬运一次,不会出现钻头刚产出就被本帧机械臂抓走又投喂的穿帧。
 */
export function tickLogistics(
  line: LogisticsLine,
  world: ArmWorld,
  powered: { belt: boolean; arm: boolean; drill: boolean },
): LogisticsTickReport {
  const rep: LogisticsTickReport = {
    beltMoves: 0, sorterMoves: 0, armGrabs: 0, armFeeds: 0, drillOres: 0,
    exitsDelivered: 0, exitsDropped: 0, exitsHeld: 0,
  };
  for (const d of line.drills) {
    const r = stepDrill(d.state, powered.drill);
    if (r.produced) rep.drillOres += 1;
  }

  /*
   * 传送带与分拣器**先把本帧的出货口全部收集起来,再统一交付**。
   *
   * 为什么不能边 step 边交付:同一帧内 A 带把货交给下游 B 带,B 带若在同一
   * 循环里已经 step 过,货就得等到下一帧 —— 这是对的;但若 B 带**还没** step,
   * 它会在本帧内再走一格,于是**同一帧货被搬了两格**,速度凭空翻倍。
   * 收集后再交付,保证「同一帧内货物只被搬运一次」这个原有约定不被破坏。
   */
  const exits: { x: number; y: number; dx: number; dy: number; item: Stack; from: ConveyorState }[] = [];

  /* ★ 第七轮 P1:世界侧的 429 过滤表 → 每台分拣器(单一事实源)。
     必须在 `stepSorter` 之前灌:否则这一帧仍然按老 `filterIds` 拐弯。 */
  const laneRules = world.sortFilters?.();
  if (laneRules !== undefined) {
    for (const s of line.sorters) applySorterFilters(s.state, laneRules);
  }

  for (const b of line.belts) {
    const r = stepConveyor(b.state, powered.belt);
    if (!r.moved) continue;
    rep.beltMoves += 1;
    if (r.exit) exits.push({ x: b.x, y: b.y, dx: r.exit.dx, dy: r.exit.dy, item: r.exit.item, from: b.state });
  }
  for (const s of line.sorters) {
    const r = stepSorter(s.state, powered.belt);
    if (!r.moved) continue;
    rep.sorterMoves += 1;
    if (r.exit) exits.push({ x: s.x, y: s.y, dx: r.exit.dx, dy: r.exit.dy, item: r.exit.item, from: s.state.conveyor });
  }

  /*
   * 统一交付出货口。任何一件都必须有明确去向 —— 交付/落地/**退回**,不许销毁。
   *
   * ⚠ `held` 分支必须真的把货放回去:`stepConveyor` 在搬满一格时已经执行了
   * `state.item = null`,货的归属权已经移交出来。只把这件事记成「待运」而不
   * 真的放回,货仍然消失 —— 那等于用一个计数器掩盖同一个缺陷。
   *
   * 退回有**两级兜底**,因为「退回原带」可能失败:
   * 在 A→B→C 的带链里,B 本帧既把自己的货交出去(`exit`),**又**从上游 A
   * 收到一件新货 —— 此时让 B 收回自己的货就无处安放了。
   * (实测:故障注入 I5 下,链式场景真的走到这里并抛出。)
   *
   *   1. 退回原带(保持流水线语义:原地等下一帧再试)
   *   2. 原带已被占 ⇒ 落到原格地面
   *   3. 连地面都放不下 ⇒ 抛出。宁可响,也不静默销毁玩家的货。
   */
  for (const e of exits) {
    const how = deliverExit(line, world, e.x, e.y, e.dx, e.dy, e.item);
    if (how === 'delivered') {
      rep.exitsDelivered += 1;
      continue;
    }
    if (how === 'dropped') {
      rep.exitsDropped += 1;
      continue;
    }
    /* held:先试退回原带 */
    if (loadConveyor(e.from, e.item)) {
      rep.exitsHeld += 1;
      continue;
    }
    /* 原带被上游货占了 ⇒ 落到原格地面 */
    if (world.drop && world.drop(e.x, e.y, e.item)) {
      rep.exitsDropped += 1;
      continue;
    }
    throw new Error('物流:出货口无处可去(原带与原地都放不下),拒绝销毁货物');
  }

  for (const a of line.arms) {
    const r = stepArm(a.state, world, a.x, a.y, powered.arm);
    if (r.grabbed) rep.armGrabs += 1;
    if (r.fed) rep.armFeeds += 1;
  }
  return rep;
}
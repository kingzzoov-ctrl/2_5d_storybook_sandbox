/**
 * 生物宿主 —— `MobWorld` 的第一份真实实现。
 *
 * ## 为什么这是缺的那一块
 *
 * `server/src/mobs/behaviors.ts` 定义了 `MobWorld` **接口**(8 个方法:
 * `probe` / `players` / `groundItems` / `consumeGroundItem` / `setFloor` /
 * `placeObj` / `spawnItem` / `emit`),25 个 AI 类全部通过它访问世界。
 *
 * 但**全仓没有任何类实现这个接口**。实测后果:
 *   - `MOB_AI_FACTORY` 有 24 条注册、`createMobAi()` 可用 —— 能造出 AI 实例;
 *   - 可是**没有任何地方调用 `ai.tick(rt, world, dt)`** —— 25 个 `tick`
 *     实现一行都没跑过;
 *   - behaviors.ts 里 30 处 `world.emit('...')` 覆盖 29 种事件 ——
 *     全部喊给空气听。
 *
 * 所以「生物行为未接入」的根因不是「缺宿主类」这么简单,而是三件事一起缺:
 *   1. 一个把 `WorldSim` 的内部结构适配成 `MobWorld` 的**宿主**;
 *   2. 一个接收 `emit` 的**事件总线**(见 `events/bus.ts`);
 *   3. 一个把 AOI 唤醒结果变成 `MobRuntime` 的**运行时映射**。
 *
 * 这一层把三者接起来。
 *
 * ## 设计要点
 *
 * **适配而非重写**:宿主只是把 `WorldGrid` / `PhysicsWorld` / `FluidField`
 * 的既有查询包装成 `MobWorld` 的 8 个方法。不复制任何地形/物理逻辑 ——
 * 那会造出第二份真相,而两份真相必然漂移。
 *
 * **`MobRuntime` 也由宿主持有**:`behaviors.ts` 要求运行时对象带 `mem`
 * (AI 私有状态槽)、`fsm`、`warns` 等字段。这些必须**跨帧存活**,
 * 否则「野猪冲了几格」「姜饼小人还剩几秒逃逸」这类状态每帧归零。
 *
 * **落地动作走确定性路径**:`setFloor` / `placeObj` / `spawnItem`
 * 直接写编排层的网格与总线,不经过 LLM 或随机源。
 */

import {
  MobFsm,
  PROBE_LEN,
  TELEGRAPH_SEC_MIN,
  type FsmConfig,
} from './fsm.ts';
/* 两行并一行:`circleWarn` / `WarnGeom` 与 `angleToDeg` 同属 `geometry.ts`,
   原先写成两条 `from './geometry.ts'`,后半条是被后人追加符号时复制出来的。 */
import { angleToDeg, circleWarn, type WarnGeom } from './geometry.ts';
import { leashClampT, zoneEntryClampT } from './territory.ts';
import {
  createMobAi,
  DefaultMobAi,
  isHostile,
  type BaseMobAi,
  type MobRuntime,
  type MobWorld,
  type GroundItem,
  type GroundItemTarget,
  type WorldPlayer,
  type DamageKind,
  type DamageResult,
  SlimeAi,
  BoarAi,
  MimicCogAi,
  BOAR_CHARGE_SPEED,
  BOAR_SELF_STUN_SEC,
  PangolinAi,
  PANGOLIN_STUN_SEC,
  PANGOLIN_ROLL_SPEED,
  LavaElemAi,
} from './behaviors.ts';
import { MobFsmState, MobBehavior, type MobDef } from '../../../shared/types/entities.ts';
import { BASE_MOVE_SPEED, secondsToTicks, TICK_HZ } from '../../../shared/types/physics.ts';
import type { EventBus, EventPayload } from '../events/bus.ts';

/* ═══════════════════════ 1. 宿主依赖 ═══════════════════════ */

/**
 * 宿主需要的**最小**世界访问能力。
 *
 * 刻意用窄接口而不是直接拿 `WorldSim`:这样宿主可以脱离完整编排层单测,
 * 也避免与 `world_sim.ts` 形成循环依赖。
 */
export interface MobHostWorld {
  /** 该格是否可站立(非实心、有支撑)。 */
  probe(x: number, y: number): boolean;
  /**
   * 从一点迈到另一点行不行(可选;高差与深水要知道「从哪来」,`probe` 单点答不了)。
   * 缺它 ⇒ 只按 `probe` 判,与此前一致。
   */
  enterable?(fromX: number, fromY: number, toX: number, toY: number): boolean;
  /**
   * 该点是否在城镇安全区里(可选)。怪**走不进**安全区:宿主在每只怪的 AI 之后统一把「从区外迈进区内」的位移
   * 截在区边(`enforceTerritory`),不管那一步是 FSM 走的还是哪个 AI 自己写的位置。
   * 判定必须与刷怪同一个来源(`spawner.inSafeZone`:镇心 + 随房间配置变的半径),宿主不自己算几何。
   * 缺它 ⇒ 没有禁入区,与此前一致。
   */
  inSafeZone?(x: number, y: number): boolean;
  /** 当前玩家列表(只读)。 */
  players(): readonly WorldPlayer[];
  /** 地面掉落物。 */
  groundItems(): readonly GroundItem[];
  /** 消耗地面物品,返回实际消耗数。 */
  consumeGroundItem(itemId: number, count: number): number;
  /** 从同一原堆实扣一件；不支持时不使用仅按编号的旧接口。 */
  consumeGroundStack?(itemId: number, target: GroundItemTarget): number;
  /** Optional original native berry contact, scoped to this one stock AI turn.
   * A selected but uncertain turn is held, not the legacy immediate debit. */
  prepareOriginalNativeSlimeBerryTurn?(life: MobRuntime): Readonly<{
    offer:(target:GroundItemTarget)=>void;settle:()=>void;
  }>|null;
  /** Only the original ordinary native Boar's already active stationary windup. */
  keepOriginalNativeBoarWindupOrigin?(life:MobRuntime):boolean;
  /** Only the original ordinary native Boar's already active locked-angle charge. */
  keepOriginalNativeBoarChargeOrigin?(life:MobRuntime):boolean;
  /** Observation of one already resolved generic swing during an exact old
   * stock Pangolin stun turn. The world decides whether it is the selected original life. */
  noteOriginalNativePangolinStunFallback?(life:MobRuntime,warn:WarnGeom):void;
  /** Only the first interior solid wall in the original dry native roll. */
  confirmOriginalNativePangolinInteriorWall?(life:MobRuntime,sample:Readonly<{
    x0:number;y0:number;x1:number;y1:number;px:number;py:number;wx:number;wy:number;target:WorldPlayer;
  }>):boolean;
  /** Observation only of the stock Boar's actual positive self-stun branch,
   * after its old higher-priority charge cooldown has already elapsed. */
  noteOriginalNativeBoarStunFallback?(life:MobRuntime,warn:WarnGeom):void;
  /** Observation of an exact stock Mimic turn that kept its unopened disguise. */
  noteOriginalNativeMimicDisguiseFallback?(life:MobRuntime,warn:WarnGeom):void;
  /** Only the stock original native Lava turn may translate its explicit
   * #320 item into the existing floor palette. Unknown keeps the old port. */
  writeOriginalNativeLavaCharFloor?(life:MobRuntime,x:number,y:number):boolean;
  /** 写地砖层(FLOOR)。 */
  setFloor(x: number, y: number, floor: number): void;
  /** 写物件层(OBJ,12 位)。 */
  placeObj(x: number, y: number, obj: number): void;
  /** 生成掉落物。 */
  spawnItem(x: number, y: number, itemId: number, count: number): void;
  /** 当前帧序(快帧)。 */
  frame(): number;
}

/* ═══════════════════════ 2. 宿主选项 ═══════════════════════ */

export interface MobHostOptions {
  /** 事件总线。省略时事件被静默丢弃(但计数仍上报,便于发现「忘了接总线」)。 */
  bus?: EventBus;
  /** 单个 AI 的预警几何上限(防某 AI 每帧 push 却不清理)。默认 64。 */
  maxWarnsPerMob?: number;
  /**
   * 确定性随机源(0..1)。
   *
   * **必须注入,不用 `Math.random`**:`MobFsm` 的 `resetGraze()` 会用 rng
   * 挑闲逛目标点与时长,而确定性回放(同种子同结果)是本项目的硬要求。
   * 默认用固定序列的 LCG,使「忘了传 rng」也仍可复现 —— 若默认成
   * `Math.random`,第一次回放不一致的排查会非常痛苦。
   */
  rng?: () => number;
}

/**
 * 默认确定性随机源:线性同余,种子固定。
 *
 * 不用 `Math.random`。这里的序列质量无关紧要(只用于挑闲逛点与时长),
 * 重要的是**同种子必同序列**。
 */
function makeDefaultRng(seed = 0x2f6e2b1): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/* ── ★ WS-FND-135:尸体保留窗口 ── */

/**
 * 尸体在「已死」状态下保留的**快帧数**,之后由编排层收尸(`WorldSim.reapDeadMobs`)。
 *
 * ## 为什么不是 0(立即移除)
 * 死亡那一帧的收尾工作还要读这条运行时:击杀结算(`settleKill` 读 `after.x/y`)、
 * 掉落落地(`dropItem` 落在击杀点)、同一击的预警结算。而且「变尸体」与
 * 「从三张表里消失」在语义上是**两件事**(前者是战斗事实,后者是生命周期事实)。
 *
 * ## 为什么必须很小
 * 尸体只要还在,`runtimes()` 每帧就仍复制排序它、AOI 仍可能唤醒它、
 * 物理仍拿它两两配对 —— 那是纯浪费。0.1 秒的余量(20Hz 时代的 2 帧)刚好,
 * 收尸在**下一帧末尾**发生(判据见 `tests/WS-FND-135`)。
 */
export const MOB_CORPSE_SEC = 0.1;
/** 尸体保留的**帧数** = `secondsToTicks(MOB_CORPSE_SEC)`(0.1 秒 ⇒ 32Hz 下 3 帧)。 */
export const MOB_CORPSE_FRAMES = secondsToTicks(MOB_CORPSE_SEC);

/* ═════════ ★ 独立速率常量(流体 / AI / Boss):与慢帧解耦的**唯一**量化点 ═════════
 *
 * owner 裁决(2026-11-21):整体提到 32Hz 之外,**流体与 AI 单独提频**。
 * 为什么是这两处:慢帧 2Hz 下它们每 0.5 秒才动一次(AI 走路一格一格跳、水流
 * 「一跳一帧」),正是**最可能糊**的地方。
 *
 * ## 单位(三个都不同,别混)
 *   `*_RATE_HZ`         = 次/秒(名义频率)
 *   `frameStrideAtRate` = 几次快帧推进一次(整数;**取上整** ⇒ 实际 ≤ 名义)
 *   `*_DT_SEC` / `frameSecondsAtRate` = 一次推进的**真实**秒数(步长 ÷ 快帧频率)
 *
 * ## 为什么量化器住在这个文件
 * AI 是**唯一**必须拿到 `dt` 的那个(FSM/steering 都是「× dt」,给错 dt 会让生物
 * 以 4 倍速移动而不报错)⇒ `dt` 与步长必须同源;流体与 Boss 共用同一个量化器
 * (全仓只有这一份 Hz→步长 的实现),避免两处各自取整出不同的节拍。
 * ⚠️ 与 shared 的 `secondsToTicks` **同一帧网格**(`TICK_HZ`),区别只在取整方向:
 *   那里是时长口径(`Math.round`,可下取),这里是**速率口径**(取上整 ⇒ 不超支)。
 *
 * ## 上限保护(超预算 ⇒ 降级,不崩)
 * · 流体:单步额度仍由 `FLUID_CELL_BUDGET` 封顶,打满只记 `deferredCells`
 *   (延后、不丢水位)—— 提频的坏表现是「比预期慢」,不是崩;
 * · AI:每 tick 推进的是 **AOI 唤醒集**(上界 = 半径内生物数),不是全世界生物;
 * · Boss:上界 = 激活 Boss 数(`BossRaidRuntime`;实测 8 Boss 单帧 30~60μs、上界
 *   500μs ⇒ 8Hz 也只有 0.5ms/秒);
 * · 真要削:改 `*_RATE_HZ` 一行(4Hz / 2Hz),不必动调度代码。
 *
 * ## 判据(RATE-4 / RATE-7 / RATE-8;实现在 `tests/WS-FND-05` §11)
 * RATE-4 AI 与 Boss 各自具名常量 = 8Hz:`tickDueAtRate(f, 8)` 在 N 帧里恰好为真
 *        `ticksInWindow(N, 8)` 次(32Hz、N=64 ⇒ 16 次),`dt` 取 `*_DT_SEC`(= 0.125s)
 *        **而不是** `SIM_SLOW_DT`;
 * RATE-7 解耦负对照:本文件与 `world/fluid.ts` 的代码里不许出现 `FAST_PER_SLOW` /
 *        `SLOW_TICK_HZ` / `isSlow` / `SIM_SLOW_DT`(扫描器掩注释);AI 的 dt 若改回
 *        `SIM_SLOW_DT`,生物会以 4 倍速移动 —— 判据钉住这一条;
 * RATE-8 「谁留在慢帧」是一份**显式清单**(见 `wiring/graph.ts` 的速率节),不是默认值。
 */

/** 快帧频率(Hz = 次/秒):转发冻结层 `TICK_HZ`(32Hz)。 */
export const FAST_FRAME_HZ = TICK_HZ;

/**
 * Hz → 快帧步长(整数帧)。**取上整** ⇒ 实际频率 ≤ 名义频率(永不超支):
 * 32Hz 帧率下 8Hz ⇒ 4 帧(精确);20Hz 帧率下 8Hz ⇒ 3 帧(6.67Hz,不足额而非超支)。
 * 非正 / 非有限的 `rateHz` ⇒ 1(每帧),不抛异常。
 *
 * `fastHz` 形参只服务判据与「目标帧率核对」(默认 = 当前 `FAST_FRAME_HZ`),
 * 调度端**不要**传它。
 */
export function frameStrideAtRate(rateHz: number, fastHz: number = FAST_FRAME_HZ): number {
  if (!Number.isFinite(rateHz) || rateHz <= 0) return 1;
  if (!Number.isFinite(fastHz) || fastHz <= 0) return 1;
  return Math.max(1, Math.ceil(fastHz / rateHz - 1e-9));
}

/** 第 `frame` 个快帧(1 起)是否该推进 `rateHz` 的那个系统 —— 调度端的唯一判据。 */
export function tickDueAtRate(frame: number, rateHz: number, fastHz: number = FAST_FRAME_HZ): boolean {
  return frame % frameStrideAtRate(rateHz, fastHz) === 0;
}

/** 跑 `frames` 个快帧 ⇒ 该系统推进了**几次**(判据 RATE-2/RATE-4 的期望值)。 */
export function ticksInWindow(frames: number, rateHz: number, fastHz: number = FAST_FRAME_HZ): number {
  return Math.floor(Math.max(0, Math.floor(frames)) / frameStrideAtRate(rateHz, fastHz));
}

/** 一次推进的**真实**时长(秒)= 步长 ÷ 快帧频率。AI/Boss 的 `dt` 必须取它。 */
export function frameSecondsAtRate(rateHz: number, fastHz: number = FAST_FRAME_HZ): number {
  return frameStrideAtRate(rateHz, fastHz) / fastHz;
}

/**
 * 生物 AI 的独立速率(Hz = 次/秒)。
 *
 * 从「慢帧(约 1.6~2Hz)」改成具名常量 8Hz:AI 的移动/转向是菜单上最显眼的「糊」源。
 * ⚠️ **必须与它同频**的还有 AOI 唤醒(`aoi.update()`)—— 用旧唤醒集推 8Hz 的 AI
 * 不报错,只会追着上一帧的位置跑;`resolveMobStrikes` 同理(结算与 AI 同一块)。
 */
export const MOB_AI_RATE_HZ = 8;

/** Boss 副本的独立速率(Hz)。与 AI 同值,但**各留一个旋钮**(可能单独调)。 */
export const BOSS_AI_RATE_HZ = 8;

/** AI 一 tick 的真实秒数(32Hz ⇒ 0.125s)。**不许用 `SIM_SLOW_DT`。** */
export const MOB_AI_DT_SEC = frameSecondsAtRate(MOB_AI_RATE_HZ);

/** Boss 一 tick 的真实秒数(同上;`tickBosses` 的护盾/眩晕倒计时是秒量纲)。 */
export const BOSS_AI_DT_SEC = frameSecondsAtRate(BOSS_AI_RATE_HZ);

/** 一帧的宿主统计。 */
export interface MobHostFrameStats {
  /** 本帧推进的生物数。 */
  ticked: number;
  /** 本帧 AI 抛错数。 */
  errors: number;
  /** 本帧 emit 的事件数。 */
  emitted: number;
  /** 本帧新产生的预警几何数。 */
  warns: number;
  /** 因预警上限被丢弃的数量。 */
  warnsDropped: number;
}

/** 单个生物被宿主推进后的结果(供编排层/测试观测)。 */
export interface MobTickResult {
  id: string;
  warns: WarnGeom[];
  error: string | null;
}

/* ═══════════════════════ 3. 宿主 ═══════════════════════ */

/**
 * 扫掠采样步长(格)。
 *
 * **必须 < 1**:世界格是 1×1 的,采样步长大于等于 1 就可能整格跳过,
 * 于是 1 格厚的墙漏检 —— 实测确认步长 4.5 格时 1 格墙会被穿过。
 * 取 0.5 留一倍余量。
 */
const PROBE_SWEEP_STEP = 0.5;

/** 原姜饼移动只读原 FSM 已选中的玩家对象；不把玩家身份放进通用目标坐标。 */
type OriginalGingerTargetRead = { selected: Readonly<{ id: string; x: number; y: number; afk: boolean }> | null };

/** 宿主内部持有的生物条目:定义 + 运行时 + AI 实例。 */
interface HostedMob {
  rt: MobRuntime;
  ai: BaseMobAi;
  creekAdult?: (p:Readonly<{x:number;y:number}>)=>Readonly<{x:number;y:number}>|null;
}
export const CREEK_PROTECTED_ADULT='mob_beaver#r2-creek-protected-adult';

export class MobHost implements MobWorld {
  private readonly world: MobHostWorld;
  private readonly bus: EventBus | null;
  private readonly maxWarns: number;
  /** 安全区判定(世界给了才有)。构造时绑好,免得每只怪每帧都新建闭包。 */
  private readonly zoneProbe: ((x: number, y: number) => boolean) | null;
  /** 确定性随机源(供 FSM 的闲逛挑点用)。 */
  readonly rng: () => number;

  /** 生物 ID → 宿主条目。用 Map 而非数组:AI 常按 ID 互查(如雷云球链接金属)。 */
  private readonly mobs = new Map<string, HostedMob>();
  /** 本帧已 emit 的事件数(用于上限)。 */
  private emitCount = 0;
  /**
   * 累计统计。
   * `leashClamped` / `safeZoneClamped`:宿主把越过拴绳 / 想闯进安全区的位移截住的次数(见 `enforceTerritory`)。
   * 规则由宿主兜着,但非 0 的数能让人看见「某个 AI 自己写的位置想出圈」—— 否则越界只会表现成「怪莫名其妙回家了」。
   */
  readonly totals = { ticks: 0, errors: 0, emitted: 0, warns: 0, warnsDropped: 0, spawned: 0, sweepClamped: 0, fsmMoves: 0, aiOverrides: 0, leashClamped: 0, safeZoneClamped: 0 };

  /**
   * 本帧 FSM 产出的兜底预警(单只生物用一次就清)。
   *
   * 不是数组:同一帧只推进一只生物,`tickMobs` 的循环是串行的,
   * 而且 `advanceFsmBase` 紧接着就会被同一只生物的预警逻辑消费。
   */
  private pendingFsmWarn: WarnGeom | null = null;
  /** Generic swings started while this SlimeAi chose food; keep their internal FSM timing. */
  private readonly silentSlimeMelee = new WeakSet<WarnGeom>();
  private originalNativeLavaCharTurn:MobRuntime|null=null;

  constructor(world: MobHostWorld, options: MobHostOptions = {}) {
    this.world = world;
    this.bus = options.bus ?? null;
    this.maxWarns = options.maxWarnsPerMob ?? 64;
    this.rng = options.rng ?? makeDefaultRng();
    const zone = world.inSafeZone;
    this.zoneProbe = zone === undefined ? null : (x, y) => zone.call(world, x, y);
  }

  /* ── 生物注册 ── */

  /**
   * 登记一只生物。重复 ID 会**替换**旧条目(重连/重生场景),
   * 但保留 `mem`:AI 私有状态不该因重生而清空(例如驯化进度)。
   *
   * ## 关于 `rt.fsm`:移动权威(方案 D,已裁决)
   *
   * `MobFsm`(`mobs/fsm.ts`)是一个**完整实现的三态 FSM** —— 闲逛挑点、
   * 45° 避障 steering、预警几何生成、攻击后摇,55 条断言在 `tests/WS-04.test.ts`
   * 全部通过。但它自带一份 `x` / `y` / `vx` / `vy`,并在 `tick()` 里
   * **自己推进位置**;而 25 个 AI 子类里 4 个**各自直接写 `rt.x` / `rt.y`**(共 7 处)。
   *
   * 早先宿主**绝不调用** `fsm.tick()`,理由是「避免两个移动权威互相覆盖」。
   * 那个选择的真实代价是:**22/24 生物 60 秒位移为 0**,与玩家在不在场无关 ——
   * 它们连游荡都不会,而**游荡逻辑只存在于 FSM 里**。
   *
   * 现在的分工(方案 D,详见 `docs/EVENT-BUS.md` §3):
   *   1. FSM 先算**基础移动**(游荡 / 警戒 / 追猎),带 45° 避障,写进 `rt`;
   *   2. AI 随后执行自己的 `tick`;
   *   3. AI **写了位置**(专属运动:野猪直线冲锋、穿山甲翻滚、蝠鲼滑翔、
   *      史莱姆跳向甜莓)就以 AI 为准,并把 FSM 位置**同步**到 AI 落点;
   *   4. AI **没写**,FSM 的位移留下。
   *
   * 第 3 步的同步不是美化:去掉它之后 FSM 与 rt 会分叉(故障注入实测偏差 4.5),
   * 表现是**生物瞬移**。所以不变量是「调用之后位置不分叉」,而不是「不调用」。
   *
   * 判据是「AI 有没有写位置」而非「AI 属于哪一类」——
   * 新增 AI 无需注册,改某个 AI 的移动也不会悄悄失效。
   */
  addMob(id: string, def: MobDef, x: number, y: number, opts: { anchorX?: number; anchorY?: number; hp?: number; leash?: number } = {}): MobRuntime {
    const hp = opts.hp ?? def.hp;
    const existed = this.mobs.get(id);
    const anchorX = opts.anchorX ?? x;
    const anchorY = opts.anchorY ?? y;

    /* 构造真实 FSM:AI 需要写 `fsm.flee` / `fsm.state`,缺了会抛
       「Cannot set properties of undefined」。宿主不是给个占位对象,
       而是给真实 FSM —— 这样 `fsm.setState()` 的状态迁移合法性检查也生效。 */
    const fsm = new MobFsm(
      id,
      {
        homeX: anchorX,
        homeY: anchorY,
        /* 拴绳:营地怪追人追到离家这么远就放弃、回家(`fsm.ts` 的 `FsmConfig.leash`);缺省不拴。 */
        leash: opts.leash,
        speed: BASE_MOVE_SPEED,
        /* 感知/攻击半径:取手册区间中值。敌对生物感知更远(要扑过来),
           温顺生物感知近(受惊才跑)。 */
        aggroRadius: isHostile(def) ? 8 : 4,
        attackRadius: 1.5,
        // 云朵绵羊受惊只逃跑，不走宿主的通用近战起手。
        autoMelee: def.id !== 'mob_sheep',
        makeTelegraph: (self: MobFsm, _target: { x: number; y: number }) =>
          circleWarn(self.x, self.y, 1.5, TELEGRAPH_SEC_MIN),
      },
      this.rng,
    );

    const rt: MobRuntime = {
      id,
      def,
      x,
      y,
      z: 0,
      hp,
      maxHp: def.hp,
      facingDeg: 0,
      mem: existed?.rt.mem ?? {},
      fsm,
      alive: hp > 0,
      warns: [],
      anchorX,
      anchorY,
    };
    this.mobs.set(id, { rt, ai: createMobAi(def) });
    return rt;
  }

  /** 移除一只生物。 */
  removeMob(id: string): boolean {
    return this.mobs.delete(id);
  }

  /**
   * ★ WS-FND-135(P1) / WS-FND-140(P1):**仍登记在册但已经死了**的实例 ID(字典序稳定)。
   *
   * 存在的理由:修前全仓 `removeMob` **零调用** ⇒ 击杀只把 `rt.alive` 置 false,
   * 尸体永久留在宿主表里(`runtimes()` 每帧仍复制排序它、AOI 仍唤醒它、
   * 物理仍拿它配对)。`deadIds()` 让「尸体还没收」从**靠肉眼读代码**变成可断言。
   *
   * ★ WS-FND-140:它不只是判据用的读口,还是**生产收尸的发现器** ——
   * `WorldSim.reapDeadMobs` 每帧先用它把「不经 `damageMob` 的死亡」补登记进
   * `deadMobs`(`behaviors.ts` 里 3 处直接 `rt.alive = false`:汤锅河蟹 /
   * 姜饼逃逸 / 宝箱自爆),`WorldSim.corpseCount` 也读它。修前只认 `damageMob`
   * 一处登记 ⇒ 这些尸体永不进账、`corpseCount` 恒 0(监视器撒谎)。
   */
  deadIds(): string[] {
    return [...this.mobs.keys()].filter((k) => this.mobs.get(k)!.rt.alive === false).sort();
  }

  /**
   * ★ WS-FND-135(P1) / WS-FND-140(P3):收尸 —— 把已死条目从**本表**摘掉,返回
   * 被摘掉的 ID(字典序)。
   *
   * ## 它是**生产路径**,不是「只被测试当注入用」
   *
   * `WorldSim.reapDeadMobs` 先按「死亡帧号 + `MOB_CORPSE_FRAMES`」算出**到点的**
   * ID 集合,再 `reapDead(ready)` 交给宿主自己摘 —— 单一入口,编排层不再直接
   * `mobs.delete`。`only` 缺省(不传)= 摘掉**全部**已死条目,这是给
   * `tests/WS-FND-135` 的注入形态用的(证明「只摘宿主一处」不够)。
   *
   * ⚠️ 只动宿主自己的表:AOI(`aoi.unregisterMob`)、物理(`physics.remove`)、
   * 刷怪计数(`spawner.remove`)的对称清理由**编排层**做(`WorldSim.reapDeadMobs`)——
   * 宿主不认识那三张表(见文件头「适配而非重写」),在这里顺手清理就会长出第二份
   * 「谁是权威」的答案。
   *
   * @param only 只摘这些 ID(仍要求它们当前 `alive === false`;不存在的 ID 被忽略)
   */
  reapDead(only?: readonly string[]): string[] {
    const dead = only === undefined
      ? this.deadIds()
      : [...new Set(only)].filter((id) => this.mobs.get(id)?.rt.alive === false).sort();
    for (const id of dead) this.mobs.delete(id);
    return dead;
  }

  /** 取运行时(只读用途;改动请通过 AI 或 onDamage)。 */
  runtimeOf(id: string): MobRuntime | null {
    return this.mobs.get(id)?.rt ?? null;
  }

  /** 已登记的生物数。 */
  get size(): number {
    return this.mobs.size;
  }

  /** 全部运行时快照(顺序稳定:按 ID 字典序)。 */
  runtimes(): MobRuntime[] {
    return [...this.mobs.keys()].sort().map((k) => this.mobs.get(k)!.rt);
  }

  /** 全部 AI 实例(顺序稳定)。供测试确认「某生物用的是哪个 AI 类」。 */
  ais(): { id: string; ctor: string }[] {
    return [...this.mobs.keys()].sort().map((k) => {
      const m = this.mobs.get(k)!;
      return { id: k, ctor: m.ai.constructor.name };
    });
  }

  /** Server installation only. The designated adult never steals loose
   * items, fights, or is interactable through ordinary attack/tool paths. */
  installCreekAdult(decide:(p:Readonly<{x:number;y:number}>)=>Readonly<{x:number;y:number}>|null):boolean {
    const h=this.mobs.get(CREEK_PROTECTED_ADULT);
    if(!h||!h.rt.alive||h.rt.def.id!=='mob_beaver'||h.creekAdult)return false;
    h.creekAdult=decide;
    return true;
  }

  /* ── 推进 ── */

  /**
   * 推进指定生物(通常来自 AOI 的活跃集合)。
   *
   * **只推进传入的 ID**:宿主不做可见性判断 —— 那是 `AoiManager` 的职责。
   * 职责分离的好处是宿主可脱离 AOI 单测。
   *
   * 顺序**按 ID 排序**:即使调用方传的集合顺序不定(Set/Map 迭代顺序、
   * AOI 唤醒顺序),行为序列也一致 —— 这是确定性的前提。
   *
   * `emit` 的 `source` 由宿主在调用栈内补上(见 `emit`)。
   */
  tickMobs(ids: readonly string[], dt: number): MobTickResult[] {
    const out: MobTickResult[] = [];
    this.emitCount = 0;
    /* 本帧 AI 发出的事件 —— **必须留下记录**。
       事件型伤害(蝎子伏击 / 穿山甲滚撞)的结算时机就是「它被发出的那一帧」,
       而 `bus.drain()` 之后事件就没了。所以宿主在本帧内攒一份,供编排层结算。 */
    this.frameEmits = [];

    for (const id of [...new Set(ids)].sort()) {
      const m = this.mobs.get(id);
      if (!m) continue;
      const { rt, ai } = m;
      if (!rt.alive) {
        out.push({ id, warns: [], error: null });
        continue;
      }

      /* 让本帧 emit 的 source 正确 —— AI 不把自己的 ID 传给 world.emit */
      this.currentSource = id;
      this.totals.ticks += 1;
      try {
        /* 记下 tick 前的位置:AI 直接写 `rt.x` / `rt.y`(实测 7 个 AI 共 8 处),
           所以宿主只能在「写完之后」检查这段位移有没有穿墙。 */
        const px0 = rt.x;
        const py0 = rt.y;
        const previousSlimeMelee = ai instanceof SlimeAi ? rt.fsm.telegraph : undefined;

        if (m.creekAdult) {
          const target=m.creekAdult({x:px0,y:py0});
          if (target&&Number.isFinite(target.x)&&Number.isFinite(target.y)&&Number.isFinite(dt)&&dt>0) {
            const dx=target.x-px0,dy=target.y-py0,d=Math.hypot(dx,dy);
            const f=d>0?Math.min(1,Math.min(.125,dt*.8)/d):0;
            const nx=px0+dx*f,ny=py0+dy*f;
            const t=this.sweepClampT(px0,py0,nx,ny);
            rt.x=px0+(nx-px0)*t;rt.y=py0+(ny-py0)*t;
            this.enforceTerritory(rt,px0,py0);
            rt.fsm.x=rt.x;rt.fsm.y=rt.y;
            if(Math.hypot(rt.x-px0,rt.y-py0)>1e-6)rt.facingDeg=angleToDeg(px0,py0,rt.x,rt.y);
          }
          rt.warns=[];
          out.push({id,warns:[],error:null});
          continue;
        }

        /* ── 方案 D:FSM 是**基础移动权威**,AI 只在专属动作时临时接管 ──
           
           实测依据(这是本决策的全部基础,别凭印象):
           宿主此前**从不调用** `fsm.tick()`(理由是怕两个移动权威互相覆盖),
           后果是 **22/24 生物 60 秒位移为 0** —— 与玩家在不在场无关,
           它们连游荡都不会。而 `fsm.tick()` 单独跑 120 帧能走 5.44 格
           (闲逛)并会追猎(3 格外接近到攻击距离)。
           
           所以「不调 FSM」不是保守选择,而是**让 22 种生物永远站着**。
           
           解决方式不是 A/B/C 任何一个,而是**按动作类型分工**:
             · FSM 先算基础移动(游荡 / 警戒 / 追猎)——它带 45° 避障 steering,
               这是 WS-04 的核心产出,不该丢;
             · AI 随后执行自己的 `tick`。若 AI **写了位置**(专属运动:野猪直线冲锋、
               穿山甲翻滚、蝠鲼参数化滑翔、史莱姆跳向甜莓),就以 AI 为准;
             · 若 AI **没写位置**(22 种都是),FSM 的位移留下。
           
           判据是「AI 有没有写位置」而不是「AI 属于哪一类」——
           这样新增 AI 时无需注册,也不会因为改了某个 AI 的移动而悄悄失效。 */
        const stockBoar = ai instanceof BoarAi && ai.tick === BoarAi.prototype.tick;
        const keepBoarWindupOrigin = stockBoar && this.world.keepOriginalNativeBoarWindupOrigin?.(rt) === true;
        const keepBoarChargeOrigin = stockBoar && !keepBoarWindupOrigin &&
          this.world.keepOriginalNativeBoarChargeOrigin?.(rt) === true;
        const keepBoarAuthoredOrigin = keepBoarWindupOrigin || keepBoarChargeOrigin;
        const gingerTargetRead: OriginalGingerTargetRead | undefined = rt.def.id === 'mob_ginger_imp' ? { selected: null } : undefined;
        const fsmTarget = this.pickFsmTarget(rt, gingerTargetRead);
        let fsmMoved = this.advanceFsmBase(rt, fsmTarget, dt, gingerTargetRead?.selected);
        // The old species winds up in place and then charges along its
        // locked bearing. Keep the FSM's timers/telegraph and return-home
        // transition, but not extra base displacement in either selected turn.
        if (keepBoarAuthoredOrigin && !rt.fsm.homing && fsmMoved) {
          rt.x=px0;rt.y=py0;rt.fsm.x=px0;rt.fsm.y=py0;
          fsmMoved=false;
        }
        const baseX = rt.x;
        const baseY = rt.y;

        /* 回家途中(被召回的拴绳怪)无视玩家:AI 这一帧不跑 —— 不产生位移、预警和事件。
           否则史莱姆朝全图最近的甜莓、穿山甲朝最近的玩家,每帧都想把怪从回家的路上拽出去,
           而且它们的攻击预警与事件照发,等于怪一边回家一边打人。AI 自己的计时器停在原地,到家后接着走;
           没拴绳的怪不会 homing,不受影响。 */
        const speciesTick = !rt.fsm.homing;
        const berryTurn = speciesTick && ai instanceof SlimeAi && ai.tick === SlimeAi.prototype.tick
          ? this.world.prepareOriginalNativeSlimeBerryTurn?.(rt) ?? null : null;
        const boarIntermediateWall = speciesTick && keepBoarChargeOrigin && dt===MOB_AI_DT_SEC
          ? this.originalNativeBoarIntermediateWallProbe(rt,px0,py0,dt) : undefined;
        const pangolinInteriorWall=speciesTick&&dt===MOB_AI_DT_SEC&&ai instanceof PangolinAi&&
          ai.tick===PangolinAi.prototype.tick&&!fsmMoved&&baseX===px0&&baseY===py0&&
          this.world.confirmOriginalNativePangolinInteriorWall!==undefined
          ? this.originalNativePangolinInteriorWallProbe(rt,px0,py0,dt) : undefined;
        const pangolinStunBefore=speciesTick&&dt===MOB_AI_DT_SEC&&ai instanceof PangolinAi&&
          ai.tick===PangolinAi.prototype.tick&&Number.isFinite(rt.mem.stunSec)&&
          rt.mem.stunSec>0&&rt.mem.stunSec<=PANGOLIN_STUN_SEC?rt.mem.stunSec:null;
        // A positive selfStun alone is not proof of the executed branch:
        // stock BoarAi first returns through any positive charge cooldown.
        const boarChargeCdBefore=stockBoar?rt.mem.chargeCd:undefined;
        const boarStunBefore=speciesTick&&dt===MOB_AI_DT_SEC&&stockBoar&&
          Number.isFinite(boarChargeCdBefore??0)&&(boarChargeCdBefore??0)<=0&&
          rt.mem.phase===0&&rt.mem.charging===0&&Number.isFinite(rt.mem.selfStun)&&
          rt.mem.selfStun>0&&rt.mem.selfStun<=BOAR_SELF_STUN_SEC?rt.mem.selfStun:null;
        const mimicDisguisedBefore=speciesTick&&dt===MOB_AI_DT_SEC&&ai instanceof MimicCogAi&&
          ai.tick===MimicCogAi.prototype.tick&&rt.mem.disguise===1&&rt.mem.looksLikeChest===1&&
          rt.mem.exposed===undefined&&rt.mem.chasing===undefined&&rt.mem.gearTeeth===undefined;
        // An optional floor translation is in scope only during this exact
        // stock species tick. Neither damage/interact nor other floor writers
        // can borrow its source. The old tick itself decides when and where.
        const previousLavaCharTurn=this.originalNativeLavaCharTurn;
        this.originalNativeLavaCharTurn=speciesTick&&dt===MOB_AI_DT_SEC&&ai instanceof LavaElemAi&&
          ai.tick===LavaElemAi.prototype.tick?rt:null;
        let warns:WarnGeom[];
        try{
          warns = speciesTick ? ((berryTurn !== null && ai instanceof SlimeAi
            ? ai.tick(rt, this, dt, berryTurn.offer) : boarIntermediateWall !== undefined && ai instanceof BoarAi
            ? ai.tick(rt, this, dt, boarIntermediateWall) : pangolinInteriorWall!==undefined&&ai instanceof PangolinAi
            ? ai.tick(rt,this,dt,pangolinInteriorWall) : ai.tick(rt, this, dt)) ?? []) : [];
        }finally{this.originalNativeLavaCharTurn=previousLavaCharTurn;}
        /* AI 是否写了位置?用「与 FSM 落点是否不同」判定,容差 1e-6 防浮点噪声。 */
        const aiWrote = Math.abs(rt.x - baseX) > 1e-6 || Math.abs(rt.y - baseY) > 1e-6;
        if (!aiWrote && fsmMoved) {
          /* AI 没动,保留 FSM 的位移(已在 advanceFsmBase 里写进 rt) */
          this.totals.fsmMoves += 1;
        } else if (aiWrote) {
          /* AI 接管:把 FSM 的内部位置同步到 AI 的落点,
             避免两条轨迹越走越远(否则下一帧 FSM 会从旧位置继续算,
             表现是生物「瞬移回 FSM 的老位置」)。 */
          rt.fsm.x = rt.x;
          rt.fsm.y = rt.y;
          this.totals.aiOverrides += 1;
        }
        /* ── 防穿墙:把 AI 写的位移夹到墙前 ──
           AI 的步长可达 4.5~5.5 格(见 probeSweep 注释),一步能跨过 1 格厚的墙。
           修在这里而不是改 25 个 AI,是为了让规则**只有一份**。
           若 AI 自己已经处理了撞墙(野猪/穿山甲会自晕并**不移动**),
           这里位移为 0,夹取无副作用。 */
        const t = this.sweepClampT(px0, py0, rt.x, rt.y);
        if (t < 1) {
          rt.x = px0 + (rt.x - px0) * t;
          rt.y = py0 + (rt.y - py0) * t;
          this.totals.sweepClamped += 1;
        }
        /* ★ WS-FND-218:怪的地盘(拴绳圈、安全区)在这里硬夹一次 —— 与防穿墙同一口径(从帧初位置沿线段取最远可走点)。
           放在防穿墙之后:几道闸都只会让位移变短,先后不影响结果,放后面是为了拿到已经截过墙的终点。 */
        this.enforceTerritory(rt, px0, py0);
        // Face only the retained base movement after both positional clamps.
        // Only the verified fallback (or absence of a species tick) has no
        // separate facing policy. Never infer ownership from a numeric value.
        if ((!speciesTick || ai instanceof DefaultMobAi) && !aiWrote && fsmMoved &&
            (Math.abs(rt.x - px0) > 1e-6 || Math.abs(rt.y - py0) > 1e-6)) {
          rt.facingDeg = angleToDeg(px0, py0, rt.x, rt.y);
        }
        /* 预警几何:本帧新产生的覆盖旧值,并强制上限。
           
           FSM 的预警**只作兜底**:AI 若产出了预警,说明它对这个动作的几何
           更精确(矩形冲锋、环形火圈),优先采用 AI 的;AI 没产出时,
           FSM 的通用圆形预警才补位 —— 否则「游荡中的生物」永远打不到人。 */
        if (speciesTick && previousSlimeMelee !== undefined && rt.mem.targetIsBerry === 1) {
          const next = rt.fsm.telegraph;
          if (rt.fsm.state === MobFsmState.TELEGRAPH_ATTACK && next !== null &&
              next !== previousSlimeMelee && !next.fired) {
            this.silentSlimeMelee.add(next.geom);
          }
        }
        const fsmWarn = this.pendingFsmWarn;
        let list = warns.length > 0 ? warns : fsmWarn !== null &&
          (previousSlimeMelee === undefined || !this.silentSlimeMelee.has(fsmWarn)) ? [fsmWarn] : [];
        this.pendingFsmWarn = null;
        let dropped = 0;
        if (list.length > this.maxWarns) {
          dropped = list.length - this.maxWarns;
          list = list.slice(0, this.maxWarns);
        }
        rt.warns = list;
        // The actual old species stun branch consumed this beat and produced
        // no attack. Preserve all FSM timing, geometry, movement and events;
        // the original world may prove that this one fallback is not a strike.
        if(pangolinStunBefore!==null&&rt.mem.stunSec===pangolinStunBefore-dt&&rt.mem.rolling===0&&
            warns.length===0&&fsmWarn!==null&&list.length===1&&list[0]===fsmWarn&&
            rt.fsm.telegraph?.geom===fsmWarn&&rt.fsm.telegraph.fired&&rt.fsm.telegraph.resolved){
          try{this.world.noteOriginalNativePangolinStunFallback?.(rt,fsmWarn);}
          catch{/* Optional observation cannot change the original AI turn. */}
        }
        if(boarStunBefore!==null&&rt.mem.selfStun===boarStunBefore-dt&&
            rt.mem.chargeCd===boarChargeCdBefore&&rt.mem.phase===0&&rt.mem.charging===0&&
            warns.length===0&&fsmWarn!==null&&list.length===1&&list[0]===fsmWarn&&
            rt.fsm.telegraph?.geom===fsmWarn&&rt.fsm.telegraph.fired&&rt.fsm.telegraph.resolved){
          try{this.world.noteOriginalNativeBoarStunFallback?.(rt,fsmWarn);}
          catch{/* Optional observation cannot change the original AI turn. */}
        }
        // A turn that really revealed the Mimic (even with no species warning)
        // is not a disguised turn. Keep that transition and its old attacks.
        if(mimicDisguisedBefore&&rt.mem.disguise===1&&rt.mem.looksLikeChest===1&&
            rt.mem.exposed===undefined&&rt.mem.chasing===undefined&&rt.mem.gearTeeth===undefined&&
            warns.length===0&&fsmWarn!==null&&list.length===1&&list[0]===fsmWarn&&
            rt.fsm.telegraph?.geom===fsmWarn&&rt.fsm.telegraph.fired&&rt.fsm.telegraph.resolved){
          try{this.world.noteOriginalNativeMimicDisguiseFallback?.(rt,fsmWarn);}
          catch{/* Optional observation cannot change the original AI turn. */}
        }
        this.totals.warns += list.length;
        this.totals.warnsDropped += dropped;
        // At the successful end of this stock AI turn, after both positional
        // clamps and warn handling, before the next AI reads the ground stock.
        berryTurn?.settle();
        out.push({ id, warns: list, error: null });
      } catch (err) {
        /* 隔离:单只生物的 AI 抛错不影响其它生物推进。
           但**必须上报** —— 否则「生物变傻」会被误认为「这生物就是这行为」。 */
        this.totals.errors += 1;
        rt.warns = [];
        out.push({ id, warns: [], error: (err as Error).message });
      } finally {
        this.currentSource = null;
      }
    }
    return out;
  }

  /**
   * ★ WS-FND-218:怪的地盘由宿主强制 —— 把这一帧的位移再夹两道:
   *   1. **拴绳**:有家的怪(营地怪)离家不得超过拴绳。越界的那一步截在圈边,并召回(放弃仇恨、直走回家);
   *   2. **安全区**:从区外迈进区内的那一步截在区边。拴着绳的怪同样召回;没拴绳的怪没有家可回,只是进不去
   *      (这时不动它的状态:放弃仇恨下一帧就会重新索敌,白白每帧重挑一次闲逛点)。
   *
   * 为什么放在宿主:`leash_probe`(23 物种 × 3 场景)实测 4 个物种越过拴绳 —— 史莱姆朝全图最近的甜莓走、野猪冲锋 6 格、
   * 穿山甲一路滚向最近的玩家、蝠鲼写死绝对坐标。共同根因是规则只写在 FSM 里,而宿主在 FSM 之后还允许 AI 自己写位置、
   * 写了就以 AI 为准。规则只放这一处(与防穿墙同理:交给 25 个 AI 各自自觉,新增一个 AI 就会漏一次);几何见 `territory.ts`。
   *
   * 起点已经在圈外 / 区内的怪(读档恢复、被挤出去)不被瞬移也不被冻住:拴绳按 `max(拴绳, 帧初离家距离)` 算,
   * 即「不许比帧初更远」,由召回领它回来;禁入区只管「从区外迈进区内」。
   */
  private enforceTerritory(rt: MobRuntime, x0: number, y0: number): void {
    const fsm = rt.fsm;
    const leashed = Number.isFinite(fsm.leash);
    let t = 1;
    let leashHit = false;
    let zoneHit = false;
    if (leashed) {
      const startDist = Math.hypot(x0 - fsm.homeX, y0 - fsm.homeY);
      const tl = leashClampT(x0, y0, rt.x, rt.y, fsm.homeX, fsm.homeY, Math.max(fsm.leash, startDist));
      if (tl < 1) {
        t = tl;
        leashHit = true;
      }
    }
    if (this.zoneProbe !== null) {
      const tz = zoneEntryClampT(this.zoneProbe, x0, y0, rt.x, rt.y);
      if (tz < 1) {
        zoneHit = true;
        if (tz < t) t = tz;
      }
    }
    if (!leashHit && !zoneHit) return;
    rt.x = x0 + (rt.x - x0) * t;
    rt.y = y0 + (rt.y - y0) * t;
    /* FSM 的内部位置跟着对齐(下一帧 `advanceFsmBase` 开头本来也会对齐,但 B04 的不分叉断言看的是本帧末)。 */
    fsm.x = rt.x;
    fsm.y = rt.y;
    if (leashHit) this.totals.leashClamped += 1;
    if (zoneHit) this.totals.safeZoneClamped += 1;
    if (leashed) fsm.recall();
  }

  /**
   * 为 FSM 挑一个目标 —— 最近的玩家,超出感知半径则返回 null。
   *
   * 用**最近的**而不是第一个:多人在场时,「先追上谁」应当按距离而非
   * 玩家加入顺序决定,否则后加入的玩家永远被忽略。
   */
  private pickFsmTarget(rt: MobRuntime, gingerTargetRead?: OriginalGingerTargetRead): { x: number; y: number } | null {
    const ps = this.players();
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    for (const p of ps) {
      if (rt.def.id === 'mob_sheep' && p.afk === true) continue;
      const d = Math.hypot(p.x - rt.x, p.y - rt.y);
      if (d < bestD) {
        bestD = d;
        best = { x: p.x, y: p.y };
        if (gingerTargetRead !== undefined) gingerTargetRead.selected = p;
      }
    }
    return best;
  }

  /**
   * 推进 FSM 的基础移动,并把落点写进 `rt`。返回「本帧是否真的移动了」。
   *
   * `probe` 用宿主自己的封锁查询 —— FSM 的 45° 避障靠它读地形
   * (实测 `steer45` 会做 3 次探针读)。传进去的是**阻塞语义**
   * (`true` = 被挡),与 `MobWorld.probe` 一致。
   */
  private advanceFsmBase(rt: MobRuntime, target: { x: number; y: number } | null, dt: number,
    originalGingerTarget?: OriginalGingerTargetRead['selected']): boolean {
    const fsm = rt.fsm;
    /* FSM 的位置可能与 rt 不同步(构造时是从 anchor 起算的)。
       每帧先对齐,保证 FSM 的轨迹接着 rt 走,而不是从老位置重算 ——
       否则第一次启用方案 D 时生物会朝 anchor 方向「瞬移」。 */
    fsm.x = rt.x;
    fsm.y = rt.y;
    // 不重选目标或替打盹玩家找替身；只用本次原选择中的同一真实活跃玩家和当前原逃逸余秒。
    const remaining = rt.def.id === 'mob_ginger_imp' ? rt.mem.escapeTimer : undefined;
    const originalGingerEscape = rt.def.id === 'mob_ginger_imp' && target !== null &&
      originalGingerTarget !== undefined && originalGingerTarget !== null && originalGingerTarget.afk === false &&
      typeof originalGingerTarget.id === 'string' && originalGingerTarget.id !== '' &&
      Number.isFinite(target.x) && Number.isFinite(target.y) && originalGingerTarget.x === target.x && originalGingerTarget.y === target.y &&
      rt.alive && Number.isFinite(rt.hp) && rt.hp > 0 && (rt.mem.escaped === undefined || rt.mem.escaped === 0) &&
      typeof remaining === 'number' && Number.isFinite(remaining) && remaining > 0
      ? { targetId: originalGingerTarget.id, remaining } : undefined;
    const g = fsm.tick(target, (px, py) => this.probe(px, py), dt, originalGingerEscape);
    /* FSM 产出的预警**只在 AI 没产出预警时**采用:AI 的特色预警
       (如火环、矩形冲锋)语义更精确,不该被通用圆形预警覆盖。 */
    if (g) this.pendingFsmWarn = g;
    else this.pendingFsmWarn = null;
    const moved = Math.abs(fsm.x - rt.x) > 1e-6 || Math.abs(fsm.y - rt.y) > 1e-6;
    if (moved) {
      rt.x = fsm.x;
      rt.y = fsm.y;
    }
    return moved;
  }

  /** 宿主一帧的汇总统计(由 `tickMobs` 的返回值算出)。 */
  static summarize(results: readonly MobTickResult[]): MobHostFrameStats {
    let warns = 0;
    let errors = 0;
    let ticked = 0;
    for (const r of results) {
      if (r.error !== null) errors += 1;
      else ticked += 1;
      warns += r.warns.length;
    }
    return { ticked, errors, emitted: 0, warns, warnsDropped: 0 };
  }

  /* ── 受击 / 交互(转发到 AI) ── */

  /**
   * 对生物结算伤害(转发到它的 AI,使格挡/反弹等特性能生效)。
   *
   * ## `currentSource` 必须在这里设置
   *
   * `emit` 靠 `currentSource` 补 `source` 字段(见 `emit` 的注释)。
   * 原先只有 `tickMobs` 设置它,于是从**外部**调用 `damage` / `interact`
   * 时,AI 在 `onDamage` 里 emit 的事件 source 会错成 `'mob'` ——
   * 事件本身产生了,但「谁发出来的」是错的,回放与诊断都会误判。
   *
   * 现在两处都设,并在 finally 里还原(嵌套调用不会污染外层)。
   */
  damage(id: string, amount: number, kind: DamageKind, fromDeg: number): DamageResult | null {
    const m = this.mobs.get(id);
    if (!m || m.creekAdult) return null;
    const prevSource = this.currentSource;
    this.currentSource = id;
    try {
      return m.ai.onDamage(m.rt, this, amount, kind, fromDeg);
    } catch (err) {
      this.totals.errors += 1;
      // 攻击结算要展开 events。异常也给空事件表，保留错误标志，不能作为一次有效命中。
      const failure: DamageResult & { errors: string[] } = {
        hpLoss: 0, blocked: false, blockedRatio: 0, reflectHearts: 0, events: [],
        errors: [err instanceof Error ? err.message : 'onDamage failed'],
      };
      return failure;
    } finally {
      this.currentSource = prevSource;
    }
  }

  /** 道具交互(喂食/敲击/钩爪)。 */
  interact(id: string, itemId: number, player: WorldPlayer): boolean {
    const m = this.mobs.get(id);
    if (!m || m.creekAdult) return false;
    const prevSource = this.currentSource;
    this.currentSource = id;
    try {
      return m.ai.onInteract(m.rt, this, itemId, player);
    } catch {
      this.totals.errors += 1;
      return false;
    } finally {
      this.currentSource = prevSource;
    }
  }

  /** AI 内部状态摘要(调试面板/测试)。 */
  inspectMob(id: string): Record<string, number> | null {
    const m = this.mobs.get(id);
    return m ? m.ai.inspect(m.rt) : null;
  }

  /* ── AI 记忆(mem)的导出 / 导入 ── */

  /**
   * 导出全部生物的 AI 记忆:可 JSON 序列化,供存档/跨区迁移。
   *
   * ## 为什么需要这个
   *
   * `mem` 原本**只活在宿主进程内** —— `addMob` 里 `mem: existed?.rt.mem ?? {}`
   * 只在同一宿主内、同一 ID 重复登记时保留。重连/换区/重启会构造新宿主,
   * 于是 `mem` 归零:姜饼小人的逃逸计时重置、野猪的冲锋相位丢失、
   * 驯化进度(`fedCount`)清零。实测:`mem={"escapeTimer":7.5,...}` 在新宿主中为 `{}`。
   *
   * 注意值是**联合类型**:`mem` 声明为 `Record<string, number>` 但
   * `GingerImpAi` 写入过字符串(`behaviors.ts:879` 的 `taunt`)。
   * 导出按 `unknown` 透传,导入时按 JSON 实际类型还原,不假设全是 number ——
   * 否则 `'你抓不到我'` 会在往返中变成 `NaN` 或抛错。
   */
  exportMem(): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {};
    for (const id of [...this.mobs.keys()].sort()) {
      const mem = this.mobs.get(id)!.rt.mem;
      /* 深拷贝一层:调用方拿到的是快照,后续 mem 变更不影响已导出数据。
         值都是原始类型(number/string/boolean),浅拷贝即足够。 */
      out[id] = { ...(mem as Record<string, unknown>) };
    }
    return out;
  }

  /**
   * 导入 AI 记忆(与 `exportMem` 对偶)。
   *
   * 只对**当前已登记**的生物写入 —— 未登记的 ID 被忽略并计入 `skipped`:
   * 生物可能已被击杀或未在本区刷新,给它凭空建 `mem` 只会造出一份
   * 没有对应实体的孤儿状态。
   *
   * 返回实际写入数与被跳过数,便于调用方断言「写完读回一致」。
   */
  importMem(data: Record<string, Record<string, unknown>>): { applied: number; skipped: number } {
    let applied = 0;
    let skipped = 0;
    for (const id of Object.keys(data).sort()) {
      const m = this.mobs.get(id);
      if (!m) {
        skipped += 1;
        continue;
      }
      const incoming = data[id];
      if (incoming === null || typeof incoming !== 'object') {
        skipped += 1;
        continue;
      }
      // 原姜饼的实际上一拍证从不随记忆导入；即便导入同值也必须等下一次原逃逸动作。
      if (m.rt.def.id === 'mob_ginger_imp') m.rt.fsm.noteOriginalGingerEscapeSpeed();
      /* 就地覆盖而不是替换对象:AI 可能已持有 `rt.mem` 的引用
         (`rt.mem.xxx = ...` 遍布 behaviors.ts),换掉对象会让旧引用失效。 */
      for (const k of Object.keys(incoming)) {
        (m.rt.mem as Record<string, unknown>)[k] = incoming[k];
      }
      applied += 1;
    }
    return { applied, skipped };
  }

  /* ═══════════ MobWorld 接口实现(25 个 AI 靠这 8 个方法访问世界)═══════════ */

  /** 该格能否站立。语义:非实心即可站立 —— 与 `BoarAi` 的撞墙判定一致。 */
  probe(x: number, y: number): boolean {
    return this.world.probe(x, y);
  }

  /** Only the already-selected actual native Boar locked turn. Read the
   * first blocked sample of its existing sweep; an enterable-only blocker
   * (or a wall behind it) is not the original solid-OBJ wall collision. */
  private originalNativeBoarIntermediateWallProbe(rt:MobRuntime,px0:number,py0:number,dt:number){
    const lock=rt.mem.lockDeg,travel=rt.mem.travel,step=BOAR_CHARGE_SPEED*dt;
    // The selected ordinary native source is the original 512 world with
    // solid-OBJ-only probe. Both ends in bounds put its segment in bounds.
    const inOriginalWorld=(x:number,y:number)=>Number.isFinite(x)&&Number.isFinite(y)&&
      x>=0&&y>=0&&x<512&&y<512;
    return (x0:number,y0:number,x1:number,y1:number):Readonly<{x:number;y:number}>|null=>{
      try {
        if(this.sweepClampT!==MobHost.prototype.sweepClampT||this.probe!==MobHost.prototype.probe||
            this.runtimeOf!==MobHost.prototype.runtimeOf||this.runtimeOf(rt.id)!==rt||!rt.alive||
            rt.mem.phase!==2||rt.mem.charging!==1||rt.fsm.homing||rt.mem.lockDeg!==lock||
            rt.mem.travel!==travel+step||x0!==px0||y0!==py0||rt.x!==x0||rt.y!==y0||
            !inOriginalWorld(x0,y0)||!inOriginalWorld(x1,y1)||this.probe(x1,y1))return null;
        const dist=Math.hypot(x1-x0,y1-y0);
        if(!Number.isFinite(dist)||Math.abs(dist-step)>1e-6||dist<=PROBE_SWEEP_STEP)return null;
        const steps=Math.ceil(dist/PROBE_SWEEP_STEP);
        const free=this.sweepClampT(x0,y0,x1,y1);
        if(!Number.isSafeInteger(steps)||steps<2||!Number.isFinite(free)||free<0||free>=1)return null;
        // sweepClampT returns 0 or the exact last free i/steps. Its first
        // blocked sample must be interior, not the old endpoint probe.
        const i=Math.round(free*steps);
        if(i<0||i+1>=steps||free!==i/steps)return null;
        const t=(i+1)/steps;
        const x=x0+(x1-x0)*t,y=y0+(y1-y0)*t;
        return this.probe(x,y)?Object.freeze({x,y}):null;
      }catch{return null;}
    };
  }

  /** The old exact roll from the unchanged base origin. The first blocked
   * sample of the existing sweep must be interior and a real solid wall,
   * not a wall behind an earlier cliff/water obstruction. */
  private originalNativePangolinInteriorWallProbe(rt:MobRuntime,originX:number,originY:number,dt:number){
    const step=PANGOLIN_ROLL_SPEED*dt;
    const inOriginalWorld=(x:number,y:number)=>Number.isFinite(x)&&Number.isFinite(y)&&
      x>=0&&y>=0&&x<512&&y<512;
    return (x0:number,y0:number,x1:number,y1:number,target:WorldPlayer):boolean=>{
      try{
        if(this.currentSource!==rt.id||this.runtimeOf!==MobHost.prototype.runtimeOf||this.runtimeOf(rt.id)!==rt||
            this.sweepClampT!==MobHost.prototype.sweepClampT||this.probe!==MobHost.prototype.probe||
            !rt.alive||rt.fsm.homing||rt.x!==x0||rt.y!==y0||x0!==originX||y0!==originY||
            rt.mem.rolling!==1||rt.mem.speed!==PANGOLIN_ROLL_SPEED||!Number.isFinite(rt.mem.stunSec??0)||
            (rt.mem.stunSec??0)>0||!inOriginalWorld(x0,y0)||!inOriginalWorld(x1,y1)||
            this.probe(x1,y1))return false;
        const dist=Math.hypot(x1-x0,y1-y0);
        if(!Number.isFinite(dist)||Math.abs(dist-step)>1e-6||dist<=PROBE_SWEEP_STEP)return false;
        const steps=Math.ceil(dist/PROBE_SWEEP_STEP),free=this.sweepClampT(x0,y0,x1,y1);
        if(!Number.isSafeInteger(steps)||steps<2||!Number.isFinite(free)||free<0||free>=1)return false;
        const i=Math.round(free*steps);
        if(i<0||i+1>=steps||free!==i/steps)return false;
        const t=(i+1)/steps,px=x0+(x1-x0)*free,py=y0+(y1-y0)*free,
          wx=x0+(x1-x0)*t,wy=y0+(y1-y0)*t;
        return this.probe(wx,wy)&&
          this.world.confirmOriginalNativePangolinInteriorWall?.(rt,Object.freeze({x0,y0,x1,y1,px,py,wx,wy,target}))===true;
      }catch{return false;}
    };
  }

  /**
   * 沿直线步进的**扫掠**障碍检测(隧道效应防护)。
   *
   * ## 为什么需要它
   *
   * `probe` 只判**终点**。而 AI 的步长可以很大:
   *   - `PangolinAi`:9.0 格/秒 × 0.5 秒 = **4.5 格/步**
   *   - `BoarAi`:11.0 格/秒 × 0.5 秒 = **5.5 格/步**
   *
   * 一步跨过 4.5~5.5 格时,若中间有一堵 1 格厚的墙而终点在墙后,
   * `probe(终点)` 返回「通行」—— 于是生物**穿墙而过**。
   * 实测确认:1 格厚墙 → 穿过;3 格以上 → 正确挡住(与步长 4.5 吻合)。
   *
   * 这不是 `probe` 的极性错误,而是**离散采样漏检中间路径**。
   *
   * @returns 从 (x0,y0) 到 (x1,y1) 的直线路径上是否有障碍
   */
  probeSweep(x0: number, y0: number, x1: number, y1: number): boolean {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    if (dist <= PROBE_SWEEP_STEP) return this.probe(x1, y1);
    const steps = Math.ceil(dist / PROBE_SWEEP_STEP);
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      if (this.probe(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)) return true;
    }
    return false;
  }

  /**
   * 沿直线找到**最远的可通行点**,返回该点的参数 t ∈ [0,1]。
   *
   * 用于把「AI 想移到 X」修正成「最远只能移到墙前」——
   * 这样生物停在墙边而不是穿过去,也不需要 AI 自己实现扫掠。
   */
  sweepClampT(x0: number, y0: number, x1: number, y1: number): number {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const enterable = this.world.enterable;
    const blocked = (fx: number, fy: number, tx: number, ty: number): boolean =>
      this.probe(tx, ty) || (enterable !== undefined && !enterable.call(this.world, fx, fy, tx, ty));
    if (dist <= PROBE_SWEEP_STEP) return blocked(x0, y0, x1, y1) ? 0 : 1;
    const steps = Math.ceil(dist / PROBE_SWEEP_STEP);
    let lastFree = 0;
    let px = x0;
    let py = y0;
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const nx = x0 + (x1 - x0) * t;
      const ny = y0 + (y1 - y0) * t;
      if (blocked(px, py, nx, ny)) break;
      lastFree = t;
      px = nx;
      py = ny;
    }
    return lastFree;
  }

  players(): readonly WorldPlayer[] {
    return this.world.players();
  }

  groundItems(): readonly GroundItem[] {
    return this.world.groundItems();
  }

  consumeGroundItem(itemId: number, count: number, target?: GroundItemTarget): number {
    if (target !== undefined) {
      return count === 1 ? (this.world.consumeGroundStack?.(itemId, target) ?? 0) : 0;
    }
    return this.world.consumeGroundItem(itemId, count);
  }

  setFloor(x: number, y: number, floor: number): void {
    const life=this.originalNativeLavaCharTurn;
    if(floor===320&&life!==null&&this.currentSource===life.id&&this.mobs.get(life.id)?.rt===life&&
      this.world.writeOriginalNativeLavaCharFloor?.(life,x,y)===true)return;
    this.world.setFloor(x, y, floor);
  }

  placeObj(x: number, y: number, obj: number): void {
    this.world.placeObj(x, y, obj);
  }

  spawnItem(x: number, y: number, itemId: number, count: number): void {
    this.totals.spawned += 1;
    this.world.spawnItem(x, y, itemId, count);
  }

  /**
   * 事件出口 —— 25 个 AI 的 30 处 `emit` 都走到这里。
   *
   * `source` 取**发起 emit 的生物 ID**:AI 通过宿主回调时没有把自己的 ID
   * 传进来,所以宿主用「当前正在推进的生物」补上。这要求 emit 只在该生物的
   * `tick` 调用栈内发出 —— `behaviors.ts` 的实际用法正是如此(每个 AI 在
   * 自己的 tick 里 emit 自己的事件)。
   *
   * 若 `bus` 未注入:事件被丢弃,但 `totals.emitted` 仍增长 ——
   * 这样「忘了接总线」会表现为「发出 30 个事件但投递 0 个」,
   * 是可观测的,而不是静默无痕。
   */
  emit(kind: string, payload: EventPayload = {}): void {
    this.emitCount += 1;
    this.totals.emitted += 1;
    /* 留一份本帧记录:事件型伤害(蝎子伏击等)必须在**被发出的那一帧**
       结算,而总线 drain 之后事件就没了。见 server/src/combat/vitals.ts §6。 */
    this.frameEmits.push({ kind, source: this.currentSource ?? 'mob' });
    if (!this.bus) return;
    this.bus.emit(kind, payload, this.currentSource ?? 'mob');
  }

  /** 当前正在 tick 的生物 ID(供 emit 补 source)。 */
  private currentSource: string | null = null;

  /**
   * 本帧 AI 发出的事件(每个 `tickMobs` 重置)。
   *
   * 存在的理由:`bus.drain()` 每帧清空投递队列,而**事件型攻击的结算时机
   * 是它被发出的那一帧**。若等到 drain 之后再去翻总线历史,会拿到
   * 「已投递过」的记录 —— 但没有任何订阅者的事件**根本不会进历史**,
   * 于是「没订阅者 = 不结算」这种诡异的耦合就出现了。
   * 所以宿主自己攒一份,与总线是否有订阅者无关。
   */
  frameEmits: { kind: string; source: string }[] = [];
}

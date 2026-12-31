/**
 * WS-04:三态 FSM 与零寻路 steering。
 *
 *   IDLE_GRAZE              → 在出生点 4 格内挑无阻挡点慢走 3~5 秒
 *   ALERT_FLEE_OR_CHASE     → 单位向量 + 左偏 45° / 右偏 45° 探针避障(只读 3 次地形数组)
 *   TELEGRAPH_ATTACK        → 0.8~1.5s 预警几何,到期后一次性结算区域伤害
 *   拴绳(leash,可选)      → 追击中离家超过拴绳就放弃、直走回家;回家途中无视玩家(IDLE_GRAZE 的一段,不是第四个状态)
 *
 * 全部逻辑为纯函数 + 少量可变状态,单次 tick 实测 < 0.01ms(见 tests/WS-04.test.ts 计时断言)。
 */

import {
  DT,
  RADIUS_WILD,
  type DynamicBody,
} from '../../../shared/types/physics.ts';
import { MobFsmState } from '../../../shared/types/entities.ts';
import { unit, angleToDeg, insideWarn, type WarnGeom } from './geometry.ts';
import type { Vec2 } from '../../../shared/types/physics.ts';

export { MobFsmState };

/* ─────────────── 参数配表(设计手册 §4.2 与 §2.1) ─────────────── */

/** 闲逛最短/最长持续秒数。 */
export const GRAZE_SEC_MIN = 3;
export const GRAZE_SEC_MAX = 5;
/** 闲逛活动半径(格,相对出生点)。 */
export const GRAZE_RADIUS = 4;
/** 闲逛移速 = BASE_MOVE_SPEED × 该系数 = 1.8 格/秒。 */
export const GRAZE_SPEED_MUL = 0.4;
/** 追逃移速系数。 */
export const CHASE_SPEED_MUL = 1.0;
/** 避障探针长度(格):前 / 左 45° / 右 45° 各读 1 次。 */
export const PROBE_LEN = 1.0;
/** 避障偏转角(度)。 */
export const AVOID_ANGLE_DEG = 45;
/** 每次 steering 固定的地形读取次数(硬上界,用于「零寻路」证明)。 */
export const PROBE_READS_PER_STEP = 3;
/** 预警时长取值区间(秒)。 */
export const TELEGRAPH_SEC_MIN = 0.8;
export const TELEGRAPH_SEC_MAX = 1.5;
/** 脱战距离:超过该值放弃追击回 IDLE_GRAZE(拴着绳的怪放弃之后走回家,见 `recall`)。 */
export const DISENGAGE_DISTANCE = 24;
/** 攻击后摇:预警结算后强制冷却,避免同帧连发(防「一帧多段伤害」)。 */
export const ATTACK_COOLDOWN_SEC = 1.2;

/** 探针结果:前进 / 左偏 45° / 右偏 45°。 */
export interface SteerResult {
  /** 实际采用的方向单位向量。 */
  dir: Vec2;
  /** 偏转档位:0 = 直行,-1 = 左偏 45°,+1 = 右偏 45°。 */
  turn: -1 | 0 | 1;
  /** 本步的地形数组读取次数(恒为 3)。 */
  reads: number;
  /** 三向探测结果,便于测试断言。 */
  blocked: { forward: boolean; left: boolean; right: boolean };
}

/**
 * 45° 避障:读 3 次地形数组(前、左偏 45°、右偏 45°)。
 *
 * 优先级:直行 > 左偏 > 右偏(左撇优先,保证同一地图下行为确定可复现)。
 * 三向全堵时回退为「反方向」(turn = 0 但 dir 取反),并标记 reads 仍为 3,
 * 使寻路成本在任何地形下都是常数,不触发递归展开。
 */
export function steer45(
  dirX: number,
  dirY: number,
  x: number,
  y: number,
  probe: (px: number, py: number) => boolean,
  probeLen: number = PROBE_LEN,
): SteerResult {
  const u = unit(dirX, dirY);
  const rad = Math.atan2(u.y, u.x);

  const test = (deg: number): boolean => {
    const a = rad + deg * (Math.PI / 180);
    return probe(x + Math.cos(a) * probeLen, y + Math.sin(a) * probeLen);
  };

  /* ── 恰好 3 次数组读取,顺序固定 ── */
  const forward = test(0);
  const left = test(-AVOID_ANGLE_DEG);
  const right = test(+AVOID_ANGLE_DEG);

  if (!forward) return { dir: u, turn: 0, reads: PROBE_READS_PER_STEP, blocked: { forward, left, right } };

  const pick = (deg: number): Vec2 => {
    const a = rad + deg * (Math.PI / 180);
    return { x: Math.cos(a), y: Math.sin(a) };
  };
  if (!left) return { dir: pick(-AVOID_ANGLE_DEG), turn: -1, reads: PROBE_READS_PER_STEP, blocked: { forward, left, right } };
  if (!right) return { dir: pick(+AVOID_ANGLE_DEG), turn: 1, reads: PROBE_READS_PER_STEP, blocked: { forward, left, right } };
  /* 全堵:原路折返,同样只读 3 次。 */
  return { dir: { x: -u.x, y: -u.y }, turn: 0, reads: PROBE_READS_PER_STEP, blocked: { forward, left, right } };
}

/* ─────────────── FSM ─────────────── */

export interface FsmConfig {
  /** 出生点锚。 */
  homeX: number;
  homeY: number;
  /** 基础移速(格/秒)。 */
  speed: number;
  /** 感知半径(格):进入后从 IDLE 转 ALERT。 */
  aggroRadius: number;
  /** 攻击触发距离(格)。 */
  attackRadius: number;
  /** 是否允许 FSM 贴近目标时自动起手；缺省保留原行为。 */
  autoMelee?: boolean;
  /** 预警几何生成器。 */
  makeTelegraph: (self: MobFsm, target: Vec2) => WarnGeom;
  /**
   * 拴绳(格):追击中离**家**超过它就放弃、直走回家(回家途中无视玩家,走进 `GRAZE_RADIUS` 才恢复索敌)。
   * 缺省 = 不拴,与旧行为一致,所有没传它的调用方不受影响。
   * 「放弃」有三种触发:离家超过拴绳、目标超出脱战距离、没有目标了。拴着绳的怪放弃之后都走回家(`recall`),
   * 不只是切回闲逛 —— 否则它会就地闲逛,下一帧又看见玩家追出去。宿主还会在 AI 之后把位置硬夹回拴绳圈里并召回
   * (`host.ts` 的 `enforceTerritory`),所以 AI 自己写位置也出不了圈。
   * 必须 > `GRAZE_RADIUS`:否则怪一出门就算到家、到家又索敌,来回抖 ⇒ 构造时按 `GRAZE_RADIUS + 1` 垫底。
   */
  leash?: number;
}

export interface TelegraphState {
  geom: WarnGeom;
  remain: number;
  fired: boolean;
  /** 结算标记:本帧是否新结算(避免重复扣血)。 */
  resolved: boolean;
}

export class MobFsm {
  state: string = MobFsmState.IDLE_GRAZE;
  id: string;
  x: number;
  y: number;
  vx = 0;
  vy = 0;
  homeX: number;
  homeY: number;
  speed: number;
  aggroRadius: number;
  attackRadius: number;
  /** 闲逛剩余秒数。 */
  grazeTimer = 0;
  /** 当前闲逛目标点。 */
  grazeTarget: Vec2;
  telegraph: TelegraphState | null = null;
  /** 累计地形数组读取次数,用于断言 steering 成本。 */
  totalProbeReads = 0;
  /** 累计 tick 数。 */
  ticks = 0;
  /** 上一次 steering 结果。 */
  lastSteer: SteerResult | null = null;
  /** 本次 ALERT 的目标点(玩家位置)。 */
  target: Vec2 = { x: 0, y: 0 };
  /** 是否「逃跑」而非「追击」(温顺/受惊生物)。 */
  flee = false;
  /** 本次原羊受惊动作交来的水平逃跑速度；只存于当前 FSM，不从物种 mem 读档。 */
  private originalSheepFleeSpeedMul = 1;
  private originalSheepFleeCalmDistance = 0;
  /** 真姜饼原逃逸拍只为下一次同目标、同剩余时间的移动提供倍率，不进入 mem。 */
  private originalGingerEscapeTurn: Readonly<{ nextTick: number; speedMul: number; remaining: number; targetId: string }> | null = null;
  /** 攻击后摇剩余秒数:>0 时不得再次进入 TELEGRAPH_ATTACK。 */
  attackCd = 0;
  /** 启用避障:测「无寻路」成本时置 false。 */
  avoid = true;
  /** 拴绳(格):追击中离家超过它就放弃、回家。`Infinity` = 不拴。见 `FsmConfig.leash`。 */
  readonly leash: number;
  /**
   * 正在回家:无视玩家,直到走进 `GRAZE_RADIUS`(见 `tickGraze`)。不变量:`homing` ⇒ 状态是 IDLE_GRAZE。
   * ⚠️ 没有「回家超时」:45° 探针不寻路,撞上整面墙会原地打转,但这样的怪只是站着(既不索敌也不攻击),
   *   不伤人;玩家走远它就被离场清掉。再加一套计时只会多一份状态。
   */
  homing = false;
  private readonly autoMelee: boolean;
  private readonly makeTelegraph: (self: MobFsm, target: Vec2) => WarnGeom;
  private readonly rng: () => number;

  constructor(id: string, cfg: FsmConfig, rng: () => number, body?: Partial<DynamicBody>) {
    this.id = id;
    this.homeX = cfg.homeX;
    this.homeY = cfg.homeY;
    this.x = body?.x ?? cfg.homeX;
    this.y = body?.y ?? cfg.homeY;
    this.speed = cfg.speed;
    this.aggroRadius = cfg.aggroRadius;
    this.attackRadius = cfg.attackRadius;
    this.autoMelee = cfg.autoMelee !== false;
    /* 拴绳垫底 `GRAZE_RADIUS + 1`:再短,怪一出门就算「离家太远」、一进门又算「到家」,会在门口来回抖。
       缺省 / NaN / 负数 / Infinity ⇒ 不拴。 */
    this.leash = cfg.leash !== undefined && Number.isFinite(cfg.leash) && cfg.leash > 0
      ? Math.max(cfg.leash, GRAZE_RADIUS + 1) : Infinity;
    this.makeTelegraph = cfg.makeTelegraph;
    this.rng = rng;
    this.grazeTarget = { x: cfg.homeX, y: cfg.homeY };
    this.resetGraze();
  }

  get radius(): number {
    return RADIUS_WILD;
  }

  /** 在出生点 GRAZE_RADIUS 内挑一个无阻挡点,并随机 3~5 秒停留。 */
  resetGraze(): void {
    this.grazeTimer = GRAZE_SEC_MIN + this.rng() * (GRAZE_SEC_MAX - GRAZE_SEC_MIN);
    const a = this.rng() * Math.PI * 2;
    const r = this.rng() * GRAZE_RADIUS;
    this.grazeTarget = { x: this.homeX + Math.cos(a) * r, y: this.homeY + Math.sin(a) * r };
  }

  /** 原羊真实受惊动作提供现有倍率与恢复距离；没有当前逃跑状态时不保留。 */
  noteOriginalSheepFleeSpeed(speedMul = 1, calmDistance = 0): void {
    if (!this.autoMelee && this.state === MobFsmState.ALERT_FLEE_OR_CHASE && this.flee && !this.homing &&
        Number.isFinite(speedMul) && speedMul > 1 && Number.isFinite(calmDistance) && calmDistance > 0) {
      this.originalSheepFleeSpeedMul = speedMul;
      this.originalSheepFleeCalmDistance = calmDistance;
    } else {
      this.originalSheepFleeSpeedMul = 1;
      this.originalSheepFleeCalmDistance = 0;
    }
  }

  /** 由原姜饼真实逃逸计时动作提供一次移动证；钩回、缺目标等只清证。 */
  noteOriginalGingerEscapeSpeed(speedMul = 1, remaining = 0, targetId = ''): void {
    this.originalGingerEscapeTurn = this.autoMelee && this.state === MobFsmState.ALERT_FLEE_OR_CHASE &&
      this.flee && !this.homing && Number.isFinite(speedMul) && speedMul > 1 &&
      Number.isFinite(remaining) && remaining > 0 && typeof targetId === 'string' && targetId !== '' &&
      Number.isSafeInteger(this.ticks) && this.ticks >= 0 && this.ticks < Number.MAX_SAFE_INTEGER
      ? { nextTick: this.ticks + 1, speedMul, remaining, targetId } : null;
  }

  /** 切换状态并清理上一状态残留。 */
  setState(next: string): void {
    if (this.state === next) return;
    this.state = next;
    this.originalSheepFleeSpeedMul = 1;
    this.originalSheepFleeCalmDistance = 0;
    this.originalGingerEscapeTurn = null;
    if (next === MobFsmState.IDLE_GRAZE) {
      this.telegraph = null;
      this.resetGraze();
    }
    if (next !== MobFsmState.TELEGRAPH_ATTACK) this.telegraph = null;
    /* 离开闲逛态(被打 / 被控制 / 重新索敌)⇒ 不再是「回家中」。仍在拴绳之外就由 `tickAlert` 开头重新判回家。 */
    if (next !== MobFsmState.IDLE_GRAZE) this.homing = false;
  }

  /**
   * 召回:放弃仇恨与预警,回到闲逛态;拴着绳的怪同时直走回家(回家途中无视玩家)。
   * 谁会调:追击中离家超过拴绳、目标跑出脱战距离、没有目标了(都在 `tickAlert`),以及宿主把越界的怪夹回圈里之后
   * (`host.ts` 的 `enforceTerritory`)。没拴绳的怪没有「家」可回:只放弃、不进回家状态,与拴绳出现之前的行为一致。
   */
  recall(): void {
    if (Number.isFinite(this.leash)) this.homing = true;
    this.setState(MobFsmState.IDLE_GRAZE);
  }

  /** 进入预警攻击态。 */
  beginTelegraph(target: Vec2): void {
    const geom = this.makeTelegraph(this, target);
    const span = Math.max(TELEGRAPH_SEC_MIN, Math.min(TELEGRAPH_SEC_MAX, geom.warnSec || 0.8));
    geom.warnSec = span;
    this.telegraph = { geom, remain: span, fired: false, resolved: false };
    this.state = MobFsmState.TELEGRAPH_ATTACK;
  }

  /**
   * 单帧推进。
   *
   * @param target 目标(玩家)位置;null 表示无目标。
   * @param probe  地形探针:`true` 表示该点被阻挡。
   * @returns 本帧结算的预警几何(未结算则 null)。
   */
  tick(target: Vec2 | null, probe: (px: number, py: number) => boolean, dt: number = DT,
    originalGingerEscape?: Readonly<{ targetId: string; remaining: number }>): WarnGeom | null {
    this.ticks += 1;
    if (this.attackCd > 0) this.attackCd = Math.max(0, this.attackCd - dt);
    // 即使调用方直接改状态，这次原羊受惊动作也不能跨到另一段移动。
    if (this.originalSheepFleeSpeedMul !== 1 &&
        (this.state !== MobFsmState.ALERT_FLEE_OR_CHASE || !this.flee || this.homing)) {
      this.noteOriginalSheepFleeSpeed();
    }
    const gingerTurn = this.originalGingerEscapeTurn;
    if (gingerTurn !== null) this.originalGingerEscapeTurn = null;
    const originalGingerMoveMul = gingerTurn !== null && gingerTurn.nextTick === this.ticks &&
      target !== null && originalGingerEscape !== undefined &&
      originalGingerEscape.targetId === gingerTurn.targetId && originalGingerEscape.remaining === gingerTurn.remaining &&
      this.autoMelee && this.state === MobFsmState.ALERT_FLEE_OR_CHASE && this.flee && !this.homing
      ? gingerTurn.speedMul : 1;
    switch (this.state) {
      case MobFsmState.IDLE_GRAZE:
        return this.tickGraze(target, probe, dt);
      case MobFsmState.ALERT_FLEE_OR_CHASE:
        return this.tickAlert(target, probe, dt, originalGingerMoveMul);
      case MobFsmState.TELEGRAPH_ATTACK:
        return this.tickTelegraph(dt);
      default:
        return null;
    }
  }

  private tickGraze(target: Vec2 | null, probe: (px: number, py: number) => boolean, dt: number): WarnGeom | null {
    /* 回家途中:走进家门才算到,到了当帧就能重新看见玩家(下面的索敌判定紧跟着跑)。 */
    if (this.homing && Math.hypot(this.x - this.homeX, this.y - this.homeY) <= GRAZE_RADIUS) this.homing = false;
    if (this.homing) return this.walkHome(probe, dt);
    if (target) {
      const d = Math.hypot(target.x - this.x, target.y - this.y);
      if (d <= this.aggroRadius) {
        this.flee = this.aggroRadius < 4;
        this.setState(MobFsmState.ALERT_FLEE_OR_CHASE);
        return null;
      }
    }
    this.grazeTimer -= dt;
    if (this.grazeTimer <= 0) this.resetGraze();

    /* 闲逛:朝目标点慢走;被阻挡则换向(同样 3 次读)。 */
    const dx = this.grazeTarget.x - this.x;
    const dy = this.grazeTarget.y - this.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.15) {
      this.resetGraze();
      this.vx = 0;
      this.vy = 0;
      return null;
    }
    const steer = steer45(dx, dy, this.x, this.y, probe);
    this.totalProbeReads += steer.reads;
    this.lastSteer = steer;
    const v = this.speed * GRAZE_SPEED_MUL;
    this.vx = steer.dir.x * v;
    this.vy = steer.dir.y * v;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    return null;
  }

  /**
   * 回家(放弃追击之后):直走向家,同样 45° 避障、每步只读 3 次地形;不索敌、不闲逛,速度同追击。
   * 「到家」的判定(走进 `GRAZE_RADIUS`)在 `tickGraze` 开头 —— 本函数只管迈步。
   */
  private walkHome(probe: (px: number, py: number) => boolean, dt: number): WarnGeom | null {
    const dx = this.homeX - this.x;
    const dy = this.homeY - this.y;
    const steer = this.avoid
      ? steer45(dx, dy, this.x, this.y, probe)
      : { dir: unit(dx, dy), turn: 0 as const, reads: 0, blocked: { forward: false, left: false, right: false } };
    this.totalProbeReads += steer.reads;
    this.lastSteer = steer;
    const v = this.speed * CHASE_SPEED_MUL;
    this.vx = steer.dir.x * v;
    this.vy = steer.dir.y * v;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    return null;
  }

  private tickAlert(target: Vec2 | null, probe: (px: number, py: number) => boolean, dt: number,
    originalGingerMoveMul: number): WarnGeom | null {
    /* 拴绳:离家太远就放弃,直走回家。放在一切判定之前 —— 追击、逃跑(受惊的温顺怪也不许跑出营地)、
       预警结算后的下一帧一视同仁。已经在回家路上的怪不会走到这里(`tickGraze` 先拦)。 */
    if (Math.hypot(this.x - this.homeX, this.y - this.homeY) > this.leash) {
      this.recall();
      return null;
    }
    if (!target) {
      this.recall();
      return null;
    }
    const dx = target.x - this.x;
    const dy = target.y - this.y;
    const dist = Math.hypot(dx, dy);

    if (dist > DISENGAGE_DISTANCE) {
      this.recall();
      return null;
    }
    /* 攻击后摇未结束时不起手,保证「预警 - 结算」严格 1:1。 */
    if (this.autoMelee && dist <= this.attackRadius && this.attackCd <= 0) {
      this.beginTelegraph(target);
      return null;
    }

    /* 逃跑 = 远离;追击 = 靠近。 */
    const sign = this.flee ? -1 : 1;
    const steer = this.avoid
      ? steer45(dx * sign, dy * sign, this.x, this.y, probe)
      : (() => {
        const u = unit(dx * sign, dy * sign);
        return { dir: u, turn: 0 as const, reads: 0, blocked: { forward: false, left: false, right: false } };
      })();
    this.totalProbeReads += steer.reads;
    this.lastSteer = steer;

    const v = this.speed * CHASE_SPEED_MUL;
    // 当前目标仍在原受惊恢复线内，才在这一段水平逃跑上用原倍率。
    const moveSpeed = !this.autoMelee && this.flee && !this.homing && this.originalSheepFleeSpeedMul > 1 &&
      dist <= this.originalSheepFleeCalmDistance ? v * this.originalSheepFleeSpeedMul : v;
    this.vx = steer.dir.x * moveSpeed;
    this.vy = steer.dir.y * moveSpeed;
    // 原姜饼证只覆盖既有逃跑水平速度，旧羊/普通步速、预警起手与回家都不消费它。
    if (originalGingerMoveMul > 1) {
      const gingerSpeed = v * originalGingerMoveMul;
      this.vx = steer.dir.x * gingerSpeed;
      this.vy = steer.dir.y * gingerSpeed;
    }
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.target = { x: target.x, y: target.y };
    return null;
  }

  private tickTelegraph(dt: number): WarnGeom | null {
    const tg = this.telegraph;
    if (!tg) {
      this.setState(MobFsmState.IDLE_GRAZE);
      return null;
    }
    tg.resolved = false;
    tg.remain -= dt;
    if (tg.remain <= 0 && !tg.fired) {
      tg.fired = true;
      tg.resolved = true;
      this.state = MobFsmState.ALERT_FLEE_OR_CHASE;
      this.attackCd = ATTACK_COOLDOWN_SEC;
      return tg.geom;
    }
    return null;
  }
}

/** 受击/被控制时强制转 ALERT(供 behaviors 调用)。 */
export function forceAlert(m: MobFsm, target: Vec2, flee = false): void {
  m.flee = flee;
  m.target = { x: target.x, y: target.y };
  m.setState(MobFsmState.ALERT_FLEE_OR_CHASE);
}

/** 结算:目标是否落在预警几何内。 */
export function resolveTelegraphHit(g: WarnGeom, px: number, py: number, pz = 0, t = 0): boolean {
  return insideWarn(g, px, py, t) && Math.abs(pz - g.z) <= g.zTolerance;
}

/** 供文档/测试使用的方向角(度)。 */
export function headingDeg(m: MobFsm): number {
  return angleToDeg(0, 0, m.vx, m.vy);
}

/**
 * 每帧成本模型。
 *
 * 唤醒生物 30 只、每只 1 次 steering(3 次数组读)+ 位置积分:
 *  - 数组读:3 × 8ns = 24ns
 *  - 三角:`sin/cos` 各 1 次,~20ns
 *  - 积分与写回:~15ns
 *  → 单怪单帧 ≈ 60~80ns;30 只 ≈ 2.1μs;32Hz 下占单帧预算(31.25ms)的 0.0067%。
 */
export function estimateFsmCostUs(activeMobs: number): number {
  return activeMobs * 0.07;
}
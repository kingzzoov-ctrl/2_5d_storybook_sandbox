/**
 * WS-FND-590 · 物理层里「没有任何套件按名字提到」的限时状态与地形机关常量:
 * `TIMED_BODY_STATES` / `isTimedBodyState` / `applyTimedBodyState` / `KNOCKBACK_STUN_SEC` /
 * `BELT_REQUIRES_POWER` / `TRAP_EPS` / `TRAP_FALL_MUL` / `VORTEX_RADIUS` / `SWEEP_REFINE_STEPS` /
 * `DEFAULT_PLAYER_MASS` / `SERVER_TICK_HZ`。
 *
 * 为什么单拎出来测:WS-02 只断言「落穴 0.4 秒碎裂」「317 推力 10」「被掼摔后进入眩晕、计时 > 0」,
 * WS-FND-295 钉的是 world_sim 对 `stateFlag` 的投影而不是物理层的互斥与到点规则。下面这些口径没有一条直接断言,
 * 它们错了玩家屏幕上看到的就是:
 *   - 倒地者(GHOST_BUBBLE)被物理层的计时器「到点放回 NORMAL」⇒ 倒地的人凭空站起;
 *   - 被泡泡困住的人挨一下击退,泡泡被眩晕顶掉(或泡泡的剩余时间被缩短);
 *   - 330 矿车制动轨在没通电时也推人 / 通电了不推,或 317 / 313 被错套上「需通电」;
 *   - 漩涡砖的吸力强度不随离格心距离线性衰减(强度直接决定「被吸得多猛」);
 *   - 落穴的下落倍率不是 1.8 倍、0.05 秒步长下晚一帧(第 9 帧而非第 8 帧)才碎裂、离开坑格后计时不清零;
 *   - 击退后的眩晕时长不是 0.4 秒;扫掠二分次数被改小后被墙挡住的位移停得离墙很远。
 *
 * 守住的是九条语义:
 *   1. `TIMED_BODY_STATES` 恰是 SLIPPING / STUNNED / BUBBLED / FROZEN,`isTimedBodyState` 对七个状态给出四真三假;
 *   2. `applyTimedBodyState`:NORMAL 无条件清;已有状态优先级 ≥ 新状态则不覆盖(计时类只推计时、取 max);否则写入;
 *      非有限 / 非正秒数一律按 0;返回值是「实际生效」的状态;
 *   3. 物理步进只把「计时类」状态到点放回 NORMAL;GHOST_BUBBLE / AFK_SHIELD 不动;计时为 0 的状态不被物理层清;
 *   4. `KNOCKBACK_STUN_SEC` = 0.4,经真实 `CarrySystem.applyImpulse` 写出,真实 `PhysicsWorld.step` 到点回 NORMAL;
 *      带盾者免疫、泡泡中的人不被顶掉;
 *   5. 330 需通电才推(没有 `poweredAt` 的地形一律不通电),317 / 313 不看电;朝向 0..3 各自的推力方向;
 *   6. 漩涡强度 = 2.4 × (1 − d / 2.0),d 为到所在格心的距离,方向指向格心,`hazards: false` 时无效果;
 *   7. 落穴倍率 1.8(`hazards: false` 时为 1)、`step(0.05)` 恰第 8 帧碎裂、离开坑格计时清零;
 *   8. `lastFreeAlong` 默认二分 12 次,非有限 / 非正的 `steps` 回落到 12;
 *   9. `DEFAULT_PLAYER_MASS` = `MASS_PLAYER`、`SERVER_TICK_HZ` = `TICK_HZ`(别名,只钉相等、不改值)。
 *
 * 不钉的:子步拆分口径(`step()` 里按「单帧位移 > 0.25 格」拆,不存在独立的速度阈值常量)与「通电只是开关、没有额外推力倍率」,
 * 这两条由 `tests/WS-FND-635-dead-physics-constants.test.ts` 用边界表和逐帧 vx 钉住;本套件只钉 330 通电与否与四个朝向。
 *
 * 运行:`tsx tests/WS-FND-590-physics-timed-state-hazards.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, near, ok, report, test } from '../shared/testing/harness.ts';
import {
  BELT_FORCE,
  BELT_REQUIRES_POWER,
  BODY_STATE_PRIORITY,
  DEFAULT_PLAYER_MASS,
  KNOCKBACK_STUN_SEC,
  PhysicsWorld,
  SERVER_TICK_HZ,
  SWEEP_REFINE_STEPS,
  TIMED_BODY_STATES,
  TRAP_DELAY,
  TRAP_EPS,
  TRAP_FALL_MUL,
  VORTEX_ACCEL,
  VORTEX_RADIUS,
  applyTimedBodyState,
  isTimedBodyState,
  lastFreeAlong,
  type PhysTerrain,
} from '../server/src/physics/world.ts';
import { CarrySystem, type CarryActor } from '../server/src/physics/carry.ts';
import { floorSlotOfId } from '../server/src/world/chunk.ts';
import {
  BodyState,
  DT,
  GRAVITY,
  MASS_PLAYER,
  TICK_HZ,
  createBody,
  secondsToTicks,
} from '../shared/types/physics.ts';

const BOUNDS = { minX: -50, minY: -50, maxX: 50, maxY: 50 };
const ALL_STATES: readonly BodyState[] = [
  BodyState.NORMAL, BodyState.SLIPPING, BodyState.STUNNED, BodyState.BUBBLED,
  BodyState.FROZEN, BodyState.GHOST_BUBBLE, BodyState.AFK_SHIELD,
];

/** 每个格子都是同一块地砖的地形(真实 `PhysTerrain` 接口,不是假夹具);`powered` 为 null 表示地形没实现 `poweredAt`。 */
function uniformTerrain(itemId: number, powered: boolean | null, face = 1): PhysTerrain {
  const slot = floorSlotOfId(itemId);
  const t: PhysTerrain = {
    floorSlotAt: () => slot,
    objIdAt: () => 0,
    elevAt: () => 1,
    faceDirAt: () => face,
  };
  if (powered !== null) t.poweredAt = () => powered;
  return t;
}

function worldOn(terrain: PhysTerrain, hazards = true): PhysicsWorld {
  return new PhysicsWorld({ terrain, bounds: BOUNDS, hazards });
}

/* ─────────────────────────── 1 / 2 限时状态表与互斥写入 ─────────────────────────── */

test('FND590-1 ★ TIMED_BODY_STATES 恰是四个计时类状态;isTimedBodyState 七个状态四真三假', () => {
  eq([...TIMED_BODY_STATES], [BodyState.SLIPPING, BodyState.STUNNED, BodyState.BUBBLED, BodyState.FROZEN],
    '计时类 = 滑倒 / 眩晕 / 泡泡 / 冻结(顺序也钉:表是公开导出)');
  const want: Record<string, boolean> = {
    NORMAL: false, SLIPPING: true, STUNNED: true, BUBBLED: true, FROZEN: true, GHOST_BUBBLE: false, AFK_SHIELD: false,
  };
  for (const s of ALL_STATES) eq(isTimedBodyState(s), want[s], `isTimedBodyState(${s})`);
  ok(!isTimedBodyState(BodyState.GHOST_BUBBLE), '★ GHOST_BUBBLE 归 combat/revive.ts 管,物理层不得当计时类(否则倒地者到点被放回 NORMAL)');
  ok(!isTimedBodyState(BodyState.AFK_SHIELD), '★ AFK_SHIELD 归 AFK 层管,同理');
});

test('FND590-2 优先级表的值钉死(互斥规则全部建立在它上面)', () => {
  eq({ ...BODY_STATE_PRIORITY }, {
    NORMAL: 0, SLIPPING: 1, STUNNED: 2, BUBBLED: 3, FROZEN: 4, GHOST_BUBBLE: 5, AFK_SHIELD: 5,
  }, '优先级:NORMAL<SLIPPING<STUNNED<BUBBLED<FROZEN<GHOST_BUBBLE=AFK_SHIELD');
});

test('FND590-3 ★ applyTimedBodyState:NORMAL 无条件清;返回值是「实际生效」的状态', () => {
  for (const cur of ALL_STATES) {
    const b = createBody('x', { state: cur, stateTimer: 5 });
    const r = applyTimedBodyState(b, BodyState.NORMAL, 9);
    eq(r, BodyState.NORMAL, `${cur} 被写 NORMAL ⇒ 返回 NORMAL`);
    eq(b.state, BodyState.NORMAL, `${cur} 被写 NORMAL ⇒ 状态清掉(含 GHOST_BUBBLE / AFK_SHIELD:显式清是调用方的权利)`);
    eq(b.stateTimer, 0, `${cur} 被写 NORMAL ⇒ 计时归零(不读传入的 9 秒)`);
  }
});

test('FND590-4 ★ applyTimedBodyState 全矩阵:已有状态优先级 ≥ 新状态 ⇒ 不覆盖;否则写入', () => {
  let bad = '';
  let pairs = 0;
  for (const cur of ALL_STATES) {
    if (cur === BodyState.NORMAL) continue;
    for (const nxt of ALL_STATES) {
      if (nxt === BodyState.NORMAL) continue;
      pairs += 1;
      const b = createBody('x', { state: cur, stateTimer: 2 });
      const r = applyTimedBodyState(b, nxt, 0.4);
      const keep = BODY_STATE_PRIORITY[cur] >= BODY_STATE_PRIORITY[nxt];
      const wantState = keep ? cur : nxt;
      if (r !== wantState) bad ||= `${cur}←${nxt} 返回 ${r},期望 ${wantState}`;
      if (b.state !== wantState) bad ||= `${cur}←${nxt} 落在 ${b.state},期望 ${wantState}`;
    }
  }
  eq(bad, '', `★ 6×6 = 36 对里没有违例(首个:${bad || '无'})`);
  eq(pairs, 36, '前置:确实跑了 36 对');
  /* 几个有名字的对子,防止矩阵里的「优先级表」与「语义」一起被改坏而互相掩护 */
  const pick = (cur: BodyState, nxt: BodyState): BodyState => applyTimedBodyState(createBody('x', { state: cur, stateTimer: 1 }), nxt, 0.4);
  eq(pick(BodyState.BUBBLED, BodyState.STUNNED), BodyState.BUBBLED, '★ 泡泡不被眩晕顶掉');
  eq(pick(BodyState.FROZEN, BodyState.BUBBLED), BodyState.FROZEN, '冻结不被泡泡顶掉');
  eq(pick(BodyState.GHOST_BUBBLE, BodyState.STUNNED), BodyState.GHOST_BUBBLE, '★ 倒地不被眩晕顶掉');
  eq(pick(BodyState.GHOST_BUBBLE, BodyState.AFK_SHIELD), BodyState.GHOST_BUBBLE, '同级(5 对 5)不覆盖:先到先得');
  eq(pick(BodyState.AFK_SHIELD, BodyState.GHOST_BUBBLE), BodyState.AFK_SHIELD, '同级反过来也不覆盖');
  eq(pick(BodyState.STUNNED, BodyState.STUNNED), BodyState.STUNNED, '同状态重复写:仍是该状态');
  eq(pick(BodyState.SLIPPING, BodyState.STUNNED), BodyState.STUNNED, '滑倒中被眩晕:眩晕优先级更高 ⇒ 写入');
  eq(pick(BodyState.NORMAL, BodyState.SLIPPING), BodyState.SLIPPING, 'NORMAL 上写任何状态都写入');
});

test('FND590-5 ★ applyTimedBodyState 的计时:不覆盖时计时类取 max(不缩短),非计时类的计时不碰;写入时用新计时', () => {
  const t = (cur: BodyState, curTimer: number, nxt: BodyState, sec: number) => {
    const b = createBody('x', { state: cur, stateTimer: curTimer });
    applyTimedBodyState(b, nxt, sec);
    return b.stateTimer;
  };
  near(t(BodyState.BUBBLED, 2, BodyState.STUNNED, 0.4), 2, 1e-12, '★ 泡泡剩 2 秒挨眩晕 0.4:泡泡计时不被缩短(取 max)');
  near(t(BodyState.BUBBLED, 0.1, BodyState.STUNNED, 0.4), 0.4, 1e-12, '泡泡只剩 0.1 秒挨眩晕 0.4:计时被推到 0.4(只推计时、不换状态)');
  near(t(BodyState.STUNNED, 0.3, BodyState.STUNNED, 0.4), 0.4, 1e-12, '同状态重复:取 max');
  near(t(BodyState.GHOST_BUBBLE, 3, BodyState.STUNNED, 0.4), 3, 1e-12, '★ 倒地(非计时类)的计时一个字节都不碰');
  near(t(BodyState.GHOST_BUBBLE, 0, BodyState.STUNNED, 0.4), 0, 1e-12, '倒地且计时 0:不被推成 0.4(否则物理层的计时器会开始数它)');
  near(t(BodyState.AFK_SHIELD, 7, BodyState.BUBBLED, 9), 7, 1e-12, 'AFK 盾同理');
  near(t(BodyState.SLIPPING, 0.1, BodyState.STUNNED, 0.4), 0.4, 1e-12, '写入时用新计时,不继承旧计时');
  near(t(BodyState.NORMAL, 0, BodyState.FROZEN, 1.25), 1.25, 1e-12, 'NORMAL 上写入:计时 = 传入秒数');
  for (const sec of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -3, 0]) {
    near(t(BodyState.NORMAL, 0, BodyState.STUNNED, sec), 0, 1e-12, `★ 秒数 ${sec}(非有限 / 非正)⇒ 计时按 0,不写 NaN / Infinity`);
  }
  const nanTimer = t(BodyState.BUBBLED, 2, BodyState.STUNNED, Number.NaN);
  near(nanTimer, 2, 1e-12, '不覆盖路径上传入 NaN 秒:泡泡计时仍是 2(max(2, 0) 而不是 NaN)');
});

/* ─────────────────────────── 3 物理步进的到点规则 ─────────────────────────── */

test('FND590-6 ★ 步进到点:只有计时类回 NORMAL;GHOST_BUBBLE / AFK_SHIELD 不被物理层放回', () => {
  for (const st of ALL_STATES) {
    const w = worldOn(uniformTerrain(301, false));
    const b = w.spawn('a', { x: 5.5, y: 5.5, z: 0, state: st, stateTimer: 0.1 });
    for (let i = 0; i < 6; i += 1) w.step();
    if (isTimedBodyState(st)) {
      eq(b.state, BodyState.NORMAL, `${st} 计时 0.1 秒走 6 帧(0.1875 秒)⇒ 回 NORMAL`);
    } else {
      eq(b.state, st, `★ ${st} 不是计时类:同样的计时到点后状态原样保留`);
    }
    eq(b.stateTimer, 0, `${st}:计时走完后归 0`);
  }
});

test('FND590-7 步进到点:没到点不回;到点那一帧恰好回;计时为 0 的状态不被物理层清', () => {
  const w = worldOn(uniformTerrain(301, false));
  const b = w.spawn('a', { x: 5.5, y: 5.5, z: 0, state: BodyState.BUBBLED, stateTimer: 4 * DT });
  for (let i = 0; i < 3; i += 1) w.step();
  eq(b.state, BodyState.BUBBLED, '走 3 帧(计时 4 帧)仍是 BUBBLED');
  near(b.stateTimer, DT, 1e-12, '计时按 dt 递减');
  w.step();
  eq(b.state, BodyState.NORMAL, '★ 第 4 帧计时走到 0 ⇒ 恰好这一帧回 NORMAL(判的是 <= 0)');
  /* 计时 0 的计时类状态:CarrySystem.syncChain 对链上第 k>0 层写 STUNNED + 计时 0,明确「不该被物理层放回 NORMAL」 */
  for (const st of TIMED_BODY_STATES) {
    const w2 = worldOn(uniformTerrain(301, false));
    const held = w2.spawn('h', { x: 5.5, y: 5.5, z: 0, state: st, stateTimer: 0 });
    for (let i = 0; i < 10; i += 1) w2.step();
    eq(held.state, st, `★ ${st} 计时为 0(由别的系统托管)⇒ 物理层不清,走 10 帧后仍是它`);
  }
});

/* ─────────────────────────── 4 击退眩晕 ─────────────────────────── */

test('FND590-8 ★ KNOCKBACK_STUN_SEC = 0.4:真实 CarrySystem.applyImpulse 写出,真实 PhysicsWorld.step 到点回 NORMAL', () => {
  near(KNOCKBACK_STUN_SEC, 0.4, 1e-12, '击退眩晕时长 0.4 秒(修前是 carry.ts 里的字面量)');
  const w = worldOn(uniformTerrain(301, false));
  const body = w.spawn('a', { x: 5.5, y: 5.5, z: 0 });
  const sys = new CarrySystem(new Map<string, CarryActor>([['a', { body, shield: false }]]));
  const r = sys.applyImpulse('a', 1, 0, 0);
  eq(r, { dvx: 1, dvy: 0, dvz: 0, blocked: false }, '质量 1 ⇒ Δv = 冲量');
  eq(body.state, BodyState.STUNNED, '被击退 ⇒ 眩晕');
  near(body.stateTimer, KNOCKBACK_STUN_SEC, 1e-12, '★ 眩晕计时 = KNOCKBACK_STUN_SEC(不是别的数)');
  const need = secondsToTicks(KNOCKBACK_STUN_SEC);
  let back = -1;
  for (let i = 1; i <= need + 8; i += 1) {
    w.step();
    if (back < 0 && body.state === BodyState.NORMAL) back = i;
  }
  eq(back, need, `★ 眩晕在第 ${need} 帧(= secondsToTicks(0.4))回 NORMAL,不早不晚`);
});

test('FND590-9 ★ 击退眩晕不顶掉泡泡、不缩短泡泡计时;带盾者免疫且状态不变', () => {
  const w = worldOn(uniformTerrain(301, false));
  const bubbled = w.spawn('b', { x: 5.5, y: 5.5, z: 0, state: BodyState.BUBBLED, stateTimer: 2 });
  const shielded = w.spawn('s', { x: 8.5, y: 8.5, z: 0 });
  const sys = new CarrySystem(new Map<string, CarryActor>([
    ['b', { body: bubbled, shield: false }],
    ['s', { body: shielded, shield: true }],
  ]));
  const r = sys.applyImpulse('b', 2, 0, 0);
  eq(r.dvx, 2, '泡泡中的人冲量照常生效(只是状态不被改写)');
  eq(bubbled.state, BodyState.BUBBLED, '★ 击退不把 BUBBLED 顶成 STUNNED');
  near(bubbled.stateTimer, 2, 1e-12, '★ 泡泡剩余 2 秒不被缩成 0.4');
  const need = secondsToTicks(KNOCKBACK_STUN_SEC);
  for (let i = 0; i < need; i += 1) w.step();
  eq(bubbled.state, BodyState.BUBBLED, `走过 ${need} 帧(眩晕时长)后泡泡仍在 ⇒ 不会因为击退而提前散`);
  const rs = sys.applyImpulse('s', 5, 0, 0);
  eq(rs, { dvx: 0, dvy: 0, dvz: 0, blocked: true }, '带盾者:冲量原样返回 0、blocked');
  eq(shielded.state, BodyState.NORMAL, '带盾者不被眩晕');
  eq(sys.stats().shieldBlocks, 1, '盾挡统计 +1');
});

/* ─────────────────────────── 5 传送带通电门禁 ─────────────────────────── */

test('FND590-10 ★ BELT_REQUIRES_POWER 只含 330;330 不通电不推、通电才推;317 / 313 不看电', () => {
  eq([...BELT_REQUIRES_POWER], [330], '需通电的地砖只有 330 矿车制动加速轨');
  eq(BELT_FORCE.get(330), 6.0, '330 通电推力 6 格/秒');
  eq(BELT_FORCE.get(313), 3.5, '313 塑胶跑道推力 3.5 格/秒');
  const velAfterOneStep = (id: number, powered: boolean | null, face = 1): { vx: number; vy: number } => {
    const w = worldOn(uniformTerrain(id, powered, face));
    const b = w.spawn('a', { x: 5.5, y: 5.5, z: 0 });
    w.step();
    return { vx: b.vx, vy: b.vy };
  };
  const z = (v: { vx: number; vy: number }) => `${v.vx.toFixed(9)},${v.vy.toFixed(9)}`;
  eq(z(velAfterOneStep(330, false)), z({ vx: 0, vy: 0 }), '★ 330 未通电:不给推力');
  eq(z(velAfterOneStep(330, null)), z({ vx: 0, vy: 0 }), '★ 330 地形没实现 poweredAt:一律按不通电(fail-closed)');
  eq(z(velAfterOneStep(330, true, 1)), z({ vx: 6, vy: 0 }), '330 通电朝东:6 格/秒');
  eq(z(velAfterOneStep(317, false)), z({ vx: 10, vy: 0 }), '★ 317 不通电也推(不被错套成需通电)');
  eq(z(velAfterOneStep(313, false)), z({ vx: 3.5, vy: 0 }), '★ 313 不通电也推');
  eq(z(velAfterOneStep(317, null)), z({ vx: 10, vy: 0 }), '317 无 poweredAt 的地形照推');
});

test('FND590-11 330 通电时四个朝向的推力方向:0 北 = -y,1 东 = +x,2 南 = +y,3 西 = -x', () => {
  const want: [number, number][] = [[0, -6], [6, 0], [0, 6], [-6, 0]];
  for (let face = 0; face < 4; face += 1) {
    const w = worldOn(uniformTerrain(330, true, face));
    const b = w.spawn('a', { x: 5.5, y: 5.5, z: 0 });
    w.step();
    near(b.vx, want[face][0], 1e-9, `朝向 ${face} 的 vx`);
    near(b.vy, want[face][1], 1e-9, `朝向 ${face} 的 vy`);
  }
});

/* ─────────────────────────── 6 漩涡 ─────────────────────────── */

test('FND590-12 ★ 漩涡 323:强度 = VORTEX_ACCEL × (1 − d / VORTEX_RADIUS),d 为到所在格心的距离', () => {
  near(VORTEX_RADIUS, 2.0, 1e-12, '吸引半径 2.0');
  near(VORTEX_ACCEL, 2.4, 1e-12, '吸引加速度 2.4');
  const pull = (x: number, y: number): { mag: number; vx: number; vy: number; n: number } => {
    const w = worldOn(uniformTerrain(323, false));
    const b = w.spawn('a', { x, y, z: 0 });
    w.step();
    const fx = w.fx.filter((f) => f.kind === 'VORTEX_PULL');
    return { mag: fx.length > 0 ? fx[0].magnitude : -1, vx: b.vx, vy: b.vy, n: fx.length };
  };
  /* 偏离格心 (5.5,5.5) 的距离 d → 期望强度 */
  const cases: [number, number, number][] = [
    [5.25, 5.5, 0.25],
    [5.0, 5.5, 0.5],
    [5.5, 5.9, 0.4],
    [5.0, 5.0, Math.hypot(0.5, 0.5)],
  ];
  for (const [x, y, d] of cases) {
    const p = pull(x, y);
    eq(p.n, 1, `(${x},${y}) 恰好一条 VORTEX_PULL`);
    near(p.mag, 2.4 * (1 - d / 2.0), 1e-9, `★ d=${d.toFixed(4)} 的强度`);
  }
  const near25 = pull(5.25, 5.5);
  const near50 = pull(5.0, 5.5);
  ok(near25.mag > near50.mag, '离格心越近吸得越猛(强度随 d 单调递减)');
  near(near25.vx / near50.vx, near25.mag / near50.mag, 1e-9, '★ 速度增量与 fx 里报的强度同源(两偏移 x 向速度之比 = 强度之比)');
});

test('FND590-13 漩涡方向指向格心;格心上无效果;hazards:false 无效果;别的地砖无效果', () => {
  const run = (itemId: number, x: number, y: number, hazards = true) => {
    const w = worldOn(uniformTerrain(itemId, false), hazards);
    const b = w.spawn('a', { x, y, z: 0 });
    w.step();
    return { vx: b.vx, vy: b.vy, n: w.fx.filter((f) => f.kind === 'VORTEX_PULL').length };
  };
  const west = run(323, 5.0, 5.5);
  ok(west.vx > 0 && west.vy === 0, `在格心西侧 ⇒ 被拉向东(vx=${west.vx},vy=${west.vy})`);
  const south = run(323, 5.5, 5.9);
  ok(south.vy < 0 && south.vx === 0, `在格心南侧(y 更大)⇒ 被拉向 -y(vx=${south.vx},vy=${south.vy})`);
  const corner = run(323, 5.0, 5.0);
  ok(corner.vx > 0 && corner.vy > 0, '在格角 ⇒ 同时向 +x +y 拉');
  near(corner.vx, corner.vy, 1e-12, '格角对称 ⇒ 两轴速度相等');
  eq(run(323, 5.5, 5.5).n, 0, '★ 正好在格心上:不产生吸力 fx(d < 1e-6 直接返回)');
  const off = run(323, 5.0, 5.5, false);
  eq(off.n, 0, '★ hazards:false ⇒ 漩涡不生效');
  eq(off.vx, 0, 'hazards:false ⇒ 速度不变');
  eq(run(301, 5.0, 5.5).n, 0, '别的地砖(301)偏离格心也没有漩涡 fx');
});

/* ─────────────────────────── 7 落穴 ─────────────────────────── */

test('FND590-14 ★ TRAP_FALL_MUL = 1.8:在落穴上空中一帧的 vz 是平地的 1.8 倍;hazards:false 时倍率为 1', () => {
  near(TRAP_FALL_MUL, 1.8, 1e-12, '落穴下落倍率 1.8');
  const vz = (itemId: number, hazards: boolean): number => {
    const w = worldOn(uniformTerrain(itemId, false), hazards);
    const b = w.spawn('a', { x: 5.5, y: 5.5, z: 3 });
    w.step();
    return b.vz;
  };
  const flat = vz(301, true);
  near(flat, GRAVITY * DT, 1e-12, '前置:平地一帧的 vz = GRAVITY × DT');
  near(vz(319, true) / flat, TRAP_FALL_MUL, 1e-12, '★ 落穴一帧 vz / 平地 = 1.8');
  near(vz(319, false), flat, 1e-12, '★ hazards:false ⇒ 落穴不加倍');
});

test('FND590-15 ★ TRAP_EPS:step(0.05) 恰好第 8 帧碎裂(0.05 累加 8 次是 0.39999999999999997,不是第 9 帧)', () => {
  near(TRAP_DELAY, 0.4, 1e-12, '前置:落穴延迟 0.4 秒');
  let acc = 0;
  for (let i = 0; i < 8; i += 1) acc += 0.05;
  ok(acc < TRAP_DELAY && TRAP_DELAY - acc < TRAP_EPS * 1000, `前置:0.05 累加 8 次 = ${acc} 严格小于 0.4(容差确实在起作用,判据不是空转)`);
  ok(TRAP_EPS > 0 && TRAP_EPS < 1e-6, 'TRAP_EPS 是吸收浮点误差的小量:大于 0、远小于一帧');
  const w = worldOn(uniformTerrain(319, false));
  w.spawn('a', { x: 5.5, y: 5.5, z: 0 });
  const totals: number[] = [];
  for (let i = 0; i < 10; i += 1) {
    w.step(0.05);
    totals.push(w.totalTraps);
  }
  eq(totals, [0, 0, 0, 0, 0, 0, 0, 1, 1, 1], '★ 前 7 帧(0.35 秒)不碎,第 8 帧碎,之后同一格不重复计');
});

test('FND590-16 ★ 离开坑格 ⇒ 落穴计时清零(再踏上要重新数满 0.4 秒)', () => {
  const trap = floorSlotOfId(319);
  const flat = floorSlotOfId(301);
  const terrain: PhysTerrain = {
    floorSlotAt: (wx: number) => (wx >= 10 ? trap : flat),
    objIdAt: () => 0,
    elevAt: () => 1,
    faceDirAt: () => 1,
  };
  const w = worldOn(terrain);
  const b = w.spawn('a', { x: 10.5, y: 5.5, z: 0 });
  for (let i = 0; i < 5; i += 1) w.step(0.05); /* 0.25 秒:未碎 */
  eq(w.totalTraps, 0, '前置:踩坑 0.25 秒未碎');
  b.x = 5.5; /* 走出坑格 */
  w.step(0.05);
  b.x = 10.5; /* 再踏回来:计时应从 0 重新数 */
  for (let i = 0; i < 7; i += 1) w.step(0.05);
  eq(w.totalTraps, 0, '★ 重新踏上后 7 帧(0.35 秒)仍未碎:若计时没清零,累计 0.25+0.35 早碎了');
  w.step(0.05);
  eq(w.totalTraps, 1, '第 8 帧(累计 0.4 秒)才碎');
});

/* ─────────────────────────── 8 扫掠二分 ─────────────────────────── */

test('FND590-17 ★ SWEEP_REFINE_STEPS = 12:默认二分 12 次;非有限 / 非正的 steps 回落到 12', () => {
  eq(SWEEP_REFINE_STEPS, 12, '默认二分 12 次(≈ 0.00024 格精度)');
  const wall = (x: number): boolean => x >= 3;
  /* 位移 4、墙在 x ≥ 3:二分 n 次后停在 4 × (3·2^n/4 向下取整 − 1 …)/2^n,12 次 = 3071/4096 × 4 */
  const at12 = 4 * (3071 / 4096);
  const d = lastFreeAlong(0, 0, 4, 0, wall);
  eq(d.blocked, true, '终点在墙里 ⇒ blocked');
  near(d.x, at12, 1e-12, `★ 默认 12 次:停在 ${at12}`);
  near(d.moved, at12, 1e-12, 'moved = 位移长度 × 最后合法比例');
  near(d.x, lastFreeAlong(0, 0, 4, 0, wall, SWEEP_REFINE_STEPS).x, 0, '默认值就是 SWEEP_REFINE_STEPS');
  ok(3 - d.x < 0.0025 && 3 - d.x > 0, '离墙不到 0.0025 格(玩家看不出被「提前挡住」)');
  near(lastFreeAlong(0, 0, 4, 0, wall, 3).x, 2.5, 1e-12, '3 次:停在 2.5(证明 steps 参数确实参与)');
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    near(lastFreeAlong(0, 0, 4, 0, wall, bad).x, at12, 1e-12, `★ steps=${bad} ⇒ 回落到 12 次`);
  }
  near(lastFreeAlong(0, 0, 4, 0, wall, 12.9).x, at12, 1e-12, 'steps=12.9 ⇒ 向下取整成 12');
});

/* ─────────────────────────── 9 别名 ─────────────────────────── */

test('FND590-18 别名常量只钉「等于它的出处」:DEFAULT_PLAYER_MASS = MASS_PLAYER、SERVER_TICK_HZ = TICK_HZ', () => {
  eq(DEFAULT_PLAYER_MASS, MASS_PLAYER, '默认玩家质量 = 冻结层 MASS_PLAYER');
  eq(DEFAULT_PLAYER_MASS, 1.0, '且就是 1.0(手册 §2.2 质量梯度 1.0 / 3.0 / 20.0 的最小一档)');
  eq(SERVER_TICK_HZ, TICK_HZ, '服务端 tick 频率 = 冻结层 TICK_HZ(scripts/verify.ts 按文本核对这条)');
  const w = worldOn(uniformTerrain(301, false));
  eq(w.spawn('a').mass, DEFAULT_PLAYER_MASS, '★ 不传 mass 刷出来的刚体质量就是 DEFAULT_PLAYER_MASS');
});

report('WS-FND-590');

/**
 * WS-FND-286 —— 传送 / 击退落地之后,客户端上行声明的 z **不许把「已着地」的刚体重新抬离地面**。
 *
 * ## 病灶(排查员读数 + 本批复核,不是推测)
 *
 * `WorldSim.applyPlayerMove` 的 z 采纳段(WS-FND-147 的「静止且权威没变 ⇒ 照旧写声明值」那一支)
 * 只看 `b.vz !== 0` 与 `b.z !== zSeen`,**不看脚下有没有地**。客户端预测器在传送 / 击退那一帧的
 * SNAP / SMOOTH 里把权威的高 z 抄进视图,之后 IGNORE 不再更新 ⇒ 它每包都报着旧高度。
 * 刚体落到 `gz` 后物理不再动 z(`b.z === zSeen`、`vz === 0`),下一包的旧高度就被写回刚体 ⇒
 * 悬空 ⇒ 再落下 ⇒ 再被写回,周期约 0.5 秒、永不收敛(立牌 z 跟着跳 2 格)。
 *
 * ## 判据口径
 *
 * - 所有场景都跑在**裸 `WorldSim`**(不经房间、不经预测器):客户端行为用一个**常量声明 z** 代替
 *   (对应预测器 SNAP / SMOOTH 之后停滞的值)—— 这是人为条件,真预测器回路见探针 `tpfix_probe.mts`。
 * - 刚体 z 取 `sim.physics.bodies.get('p1')`(权威),不取投影。
 * - 每个「修复」都配**负对照**:起跳 / 台阶 / 声明低于或等于权威 的既有行为必须**逐位不变**。
 *
 * ⚠️ 断言右侧一律用字面量(`2` / `0` / `16`),不从被测模块取期望值。
 */
import { test, eq, near, report } from '../shared/testing/harness.ts';
import { TICK_HZ } from '../shared/types/physics.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';

/** 一张安静的图:`mobs: false` 不刷怪,`wiring: false` 不挂集成。 */
function bareSim(): WorldSim {
  return new WorldSim({ sizeCells: 24, mobs: false, wiring: false });
}

/**
 * 台地:格 3..8 × 3..8 抬到 `elev = 3` ⇒ `groundZAt = (3 & 3) - 1 = 2`。
 * 台地外一格(9,y)与平地都是 `gz = 0`。
 */
function plateauSim(): WorldSim {
  const sim = bareSim();
  for (let y = 3; y <= 8; y += 1) {
    for (let x = 3; x <= 8; x += 1) sim.setCell(x, y, { elev: 3 });
  }
  /* 传送目标变体(FND286-7 / 8 用,位置避开其它用例的 5.5 / 8.5 / 15.5 坐标):
     (19,19) elev=2 ⇒ gz=1 的低台阶格;(19,21) elev=0 ⇒ gz=-1 的深沟格(刚体硬钳在 z=0)。 */
  sim.setCell(19, 19, { elev: 2 });
  sim.setCell(19, 21, { elev: 0 });
  return sim;
}

const body = (sim: WorldSim) => sim.physics.bodies.get('p1')!;

/**
 * 台地上落稳,并先发过几包「声明 = 权威 z」的报文:与真实客户端在台地上走动同形
 * (`zSeen` 基线随之从出生值 0 抬到 2)。只落稳不发包时基线仍是 0,那是另一种前提(见 FND286-9)。
 */
function settledOnPlateau(x: number, y: number): WorldSim {
  const sim = plateauSim();
  sim.addPlayer('p1', x, y);
  for (let i = 0; i < 5; i += 1) sim.tick();
  for (let i = 0; i < 3; i += 1) {
    const b = body(sim);
    sim.applyPlayerMove('p1', b.x, b.y, 2);
    sim.tick();
  }
  return sim;
}

/** 每 tick 上行同一个常量声明 z(预测器 SNAP / SMOOTH 之后停滞的值)并推进一帧,刚体 z 逐帧追加进 `zs`。 */
function claimLoop(sim: WorldSim, claim: number, ticks: number, zs: number[]): void {
  for (let i = 0; i < ticks; i += 1) {
    const b = body(sim);
    sim.applyPlayerMove('p1', b.x, b.y, claim);
    sim.tick();
    zs.push(body(sim).z);
  }
}

/** 最后 2 秒里 z 不等于 `v` 的帧数。 */
function tailNotEqual(zs: number[], v: number): number {
  return zs.slice(-TICKS_2S).filter((z) => z !== v).length;
}

/** 5 秒与 2 秒的帧数(口径与探针「最后 2s」一致)。 */
const TICKS_5S = 5 * TICK_HZ;
const TICKS_2S = 2 * TICK_HZ;

/** 向上跳变次数:相邻两帧 z 抬升超过 0.05 格(探针同口径)。 */
function liftCount(zs: number[]): number {
  let n = 0;
  for (let i = 1; i < zs.length; i += 1) {
    if (zs[i]! - zs[i - 1]! > 0.05) n += 1;
  }
  return n;
}

/** 最后 2 秒里 z 不等于 0 的帧数。 */
function nonZeroTail(zs: number[]): number {
  return zs.slice(-TICKS_2S).filter((z) => z !== 0).length;
}

/* ══════════════════ (a)(b) 触发入口:传送 / 击退落崖 ══════════════════ */

test('FND286-1 ★ 台地→平地传送,预测器 z 恒为 2:刚体落到 gz=0 并保持,着地后零向上跳变', () => {
  const sim = plateauSim();
  sim.addPlayer('p1', 5.5, 5.5);
  for (let i = 0; i < 5; i += 1) sim.tick();
  eq(body(sim).z, 2, '前置:台地上落稳 z=2');
  eq(body(sim).vz, 0, '前置:台地上 vz=0');

  sim.setPlayerPos('p1', 15.5, 15.5);
  eq(sim.physics.groundZAt(15.5, 15.5), 0, '前置:传送目标 gz=0');

  const zs: number[] = [body(sim).z];
  for (let i = 0; i < TICKS_5S; i += 1) {
    sim.applyPlayerMove('p1', 15.5, 15.5, 2);
    sim.tick();
    zs.push(body(sim).z);
  }
  /* 订正(本判据自己的前提,非放宽):原先这里断言「第 16 帧 z 首次为 0」,那是「搬家只写 x/y、刚体从旧高度自由下坠」
     的旧物理口径;`setPlayerPos` 落到目标格地面之后,搬家当下 z 已是 gz,这一条改由 FND286-12 精确钉住
     (`zs[0] === 0`)。FND286-1 只钉「着地后不被抬回去」,与 `setPlayerPos` 是否重置 z 无关。 */
  eq(liftCount(zs), 0, '★★ 着地后不得有任何向上跳变(修前每 17 帧被写回 2)');
  eq(nonZeroTail(zs), 0, '★★ 最后 2 秒 z 恒为 0');
  eq(zs[zs.length - 1], 0, '5 秒后收敛到 gz=0');
  eq(body(sim).vz, 0, '5 秒后 vz=0(没有在反复下落)');
  eq(sim.lastZAuthority, { declared: 2, applied: 0, source: 'SERVER' }, '最后一包的裁决:声明 2 被拒,按权威 0');
});

test('FND286-2 ★ 台地边被击退走下悬崖(不经传送):同样收敛到 gz=0,着地后零向上跳变', () => {
  const sim = settledOnPlateau(8.5, 5.5);
  eq(body(sim).z, 2, '前置:台地边上落稳 z=2');
  eq(sim.applyKnockback('p1', 6.5, 5.5, 1.5), true, '前置:从台地内侧向外击退 1.5 格');

  const zs: number[] = [body(sim).z];
  claimLoop(sim, 2, TICKS_5S, zs);
  eq(sim.knockbackOf('p1'), false, '前置:击退窗口已关');
  eq(sim.physics.groundZAt(body(sim).x, body(sim).y), 0, '前置:刚体已被推出台地,脚下 gz=0');
  eq(liftCount(zs), 0, '★★ 着地后不得有任何向上跳变');
  eq(nonZeroTail(zs), 0, '★★ 最后 2 秒 z 恒为 0');
  eq(zs[zs.length - 1], 0, '收敛到 gz=0');
});

/* ══════════════════ (c) 起跳 / 起跳中击退:仍照常 ══════════════════ */

/**
 * 平地起跳的 z 轨迹。`withClient=true` 时客户端每 tick 上行**与权威一致**的 z(同步良好的客户端),
 * 这样空中那几十帧里声明 z 恒大于 gz —— 任何「声明 z > gz 就压平」的错误实现都会在这里露馅。
 */
function jumpTrace(withClient: boolean, knock: boolean): number[] {
  const sim = bareSim();
  sim.addPlayer('p1', 15.5, 15.5);
  for (let i = 0; i < 5; i += 1) sim.tick();
  eq(sim.tryPlayerJump('p1').jumped, true, '前置:平地起跳成功');
  const zs: number[] = [];
  for (let i = 0; i < 3 * TICK_HZ; i += 1) {
    if (knock && i === 4) eq(sim.applyKnockback('p1', 13.5, 15.5, 1.5), true, '前置:起跳中被击退');
    const b = body(sim);
    if (withClient) sim.applyPlayerMove('p1', b.x, b.y, b.z);
    sim.tick();
    zs.push(body(sim).z);
  }
  return zs;
}

test('FND286-3 ★ 平地起跳(J1):上行 z 对弧线零影响,峰值不被压低,落地后 z=0', () => {
  const control = jumpTrace(false, false);
  const withClient = jumpTrace(true, false);
  near(Math.max(...control), 1, 1e-9, '前置:无报文时起跳峰值 = 1(对照真的跳了)');
  eq(withClient, control, '★★ 有上行报文的 z 轨迹与「没有任何报文」逐 tick 一致');
  eq(withClient[withClient.length - 1], 0, '落地后 z = gz = 0');
  eq(nonZeroTail(withClient), 0, '最后 2 秒 z 恒为 0');
});

test('FND286-4 ★ 起跳中被击退(J2):同样逐 tick 一致,峰值不被压低,落地后 z=0', () => {
  const control = jumpTrace(false, true);
  const withClient = jumpTrace(true, true);
  near(Math.max(...control), 1, 1e-9, '前置:击退不改垂直弧线,峰值 = 1');
  eq(withClient, control, '★★ 有上行报文的 z 轨迹与「没有任何报文」逐 tick 一致');
  eq(withClient[withClient.length - 1], 0, '落地后 z = gz = 0');
  eq(nonZeroTail(withClient), 0, '最后 2 秒 z 恒为 0');
});

/* ══════════════════ (d) 声明低于或等于权威:既有采纳行为不变 ══════════════════ */

test('FND286-5 负对照:声明 z 低于或等于权威 ⇒ 仍照旧采纳(下一物理帧再钳回 gz)', () => {
  const sim = plateauSim();
  sim.addPlayer('p1', 5.5, 5.5);
  for (let i = 0; i < 5; i += 1) sim.tick();

  sim.applyPlayerMove('p1', 5.5, 5.5, 2);
  eq(sim.lastZAuthority, { declared: 2, applied: 2, source: 'SERVER' }, '第一包:zSeen 基线(0)≠2 ⇒ 仍按权威(WS-FND-147 既有)');
  sim.applyPlayerMove('p1', 5.5, 5.5, 2);
  eq(sim.lastZAuthority, { declared: 2, applied: 2, source: 'CLIENT' }, '声明 = 权威 = gz ⇒ 采纳');
  sim.applyPlayerMove('p1', 5.5, 5.5, 1);
  eq(sim.lastZAuthority, { declared: 1, applied: 1, source: 'CLIENT' }, '★ 声明低于权威 ⇒ 采纳');
  eq(body(sim).z, 1, '刚体 z 真的被写成 1');
  sim.tick();
  eq(body(sim).z, 2, '下一物理帧钳回 gz=2');

  const flat = bareSim();
  flat.addPlayer('p1', 15.5, 15.5);
  for (let i = 0; i < 5; i += 1) flat.tick();
  flat.applyPlayerMove('p1', 15.5, 15.5, 0);
  eq(flat.lastZAuthority, { declared: 0, applied: 0, source: 'CLIENT' }, '平地:声明 0 = gz ⇒ 采纳');
});

/* ══════════════════ (e) 台阶登顶:不被误拒 ══════════════════ */

test('FND286-6 ★ 走上 gz=1 的台阶:声明 = 新格地面高度 ⇒ 包一落地刚体 z 就是 1(不被误拒)', () => {
  const sim = bareSim();
  for (let x = 12; x <= 20; x += 1) sim.setCell(x, 15, { elev: 2 });
  eq(sim.physics.groundZAt(12.5, 15.5), 1, '前置:台阶格 gz=1');
  sim.addPlayer('p1', 10.5, 15.5);
  for (let i = 0; i < 3; i += 1) sim.tick();

  let firstStairPacket = -1;
  for (let i = 1; i <= 24; i += 1) {
    const nx = 10.5 + i * 0.2;
    const g = sim.physics.groundZAt(nx, 15.5);
    sim.applyPlayerMove('p1', nx, 15.5, g);
    if (g === 1 && firstStairPacket < 0) firstStairPacket = i;
    eq(body(sim).z, g, `第 ${i} 包刚落地:z 等于新格地面高度 ${g}`);
    eq(sim.lastZAuthority, { declared: g, applied: g, source: 'CLIENT' }, `第 ${i} 包:声明 = 地面高度 ⇒ 采纳`);
    sim.tick();
  }
  /* x = 10.5 + 0.2·i,台阶从格 12 起:i=7 → 11.9(格 11)、i=8 → 12.1(格 12) ⇒ 第 8 包。 */
  eq(firstStairPacket, 8, '前置:第 8 包是第一个踏上台阶格的报文');
});

test('FND286-7 ★ 台地→gz=1 低台阶格传送,预测器 z 恒为 2:刚体落到 1 并保持,零向上跳变(落脚点不是 0 也成立)', () => {
  const sim = settledOnPlateau(5.5, 5.5);
  sim.setPlayerPos('p1', 19.5, 19.5);
  eq(sim.physics.groundZAt(19.5, 19.5), 1, '前置:传送目标 gz=1');

  const zs: number[] = [body(sim).z];
  claimLoop(sim, 2, TICKS_5S, zs);
  eq(liftCount(zs), 0, '★★ 着地后不得有任何向上跳变');
  eq(tailNotEqual(zs, 1), 0, '★★ 最后 2 秒 z 恒为 1(落在台阶高度,不是被压到 0)');
  eq(body(sim).vz, 0, '5 秒后 vz=0');
  eq(sim.lastZAuthority, { declared: 2, applied: 1, source: 'SERVER' }, '最后一包的裁决:声明 2 被拒,按权威 1');
});

/* ══════════════════ (f) 深沟格:同一条规则 ══════════════════ */

test('FND286-8 ★ 台地→深沟格(gz=-1,刚体硬钳在 z=0)传送:声明 2 抬不起来,z 恒为 0', () => {
  const sim = settledOnPlateau(5.5, 5.5);
  sim.setPlayerPos('p1', 19.5, 21.5);
  eq(sim.physics.groundZAt(19.5, 21.5), -1, '前置:传送目标 gz=-1');

  const zs: number[] = [body(sim).z];
  claimLoop(sim, 2, TICKS_5S, zs);
  eq(liftCount(zs), 0, '★ 没有任何向上跳变');
  eq(tailNotEqual(zs, 0), 0, '★ 最后 2 秒 z 恒为 0(冻结层硬钳 ≥ 0)');
});

/* ══════════════════ (g) 已知残余:从未发过包的玩家 ══════════════════ */

test('FND286-9 已知残余:台地上从未发过包(基线仍是出生值 0)就被击退落崖 ⇒ 首个声明被采纳一次,随后标记置位并收敛', () => {
  const sim = plateauSim();
  sim.addPlayer('p1', 8.5, 5.5);
  for (let i = 0; i < 5; i += 1) sim.tick();
  eq(body(sim).z, 2, '前置:台地边上落稳 z=2');
  eq(sim.applyKnockback('p1', 6.5, 5.5, 1.5), true, '前置:向外击退 1.5 格');

  const zs: number[] = [body(sim).z];
  claimLoop(sim, 2, TICKS_5S, zs);
  /* 为什么消不掉:这个玩家的 `zSeen` 还是出生值 0,着地后第一包「声明 2 > 刚体 0 且 > last 0」与
     WS-FND-147 的 FND147-2(新玩家声明 3,owner 裁决「静止时报文里的 z 仍被接受」)状态上无法区分,
     只能照旧采纳。采纳后刚体再落一次,这一次 `last=2 ≥ 声明 2` ⇒ 判为陈旧回声 ⇒ 置标记 ⇒ 收敛。 */
  eq(liftCount(zs), 1, '★ 残余:恰好 1 次向上跳变(首个声明被采纳),不是每 17 帧一次');
  eq(tailNotEqual(zs, 0), 0, '★ 最后 2 秒 z 恒为 0(标记置位后收敛)');
  eq(body(sim).vz, 0, '5 秒后 vz=0');
});

/* ══════════════════ (h) 标记的生命周期 ══════════════════ */

/** 台地→平地传送后跑 2 秒,标记已置位(声明 2 持续被拒),刚体停在 gz=0。 */
function markedSim(): WorldSim {
  const sim = settledOnPlateau(5.5, 5.5);
  sim.setPlayerPos('p1', 15.5, 15.5);
  claimLoop(sim, 2, 2 * TICK_HZ, []);
  eq(sim.lastZAuthority, { declared: 2, applied: 0, source: 'SERVER' }, '前置:标记在场,声明 2 被拒');
  eq(body(sim).z, 0, '前置:刚体已落到 gz=0');
  return sim;
}

test('FND286-10 标记会释放:客户端报出不高于刚体的 z 之后,新的高声明恢复采纳(不是永久锁死)', () => {
  const sim = markedSim();
  sim.applyPlayerMove('p1', 15.5, 15.5, 0);
  eq(sim.lastZAuthority, { declared: 0, applied: 0, source: 'CLIENT' }, '★ 客户端认到权威(声明 0 = 刚体)⇒ 清标记并采纳');
  sim.applyPlayerMove('p1', 15.5, 15.5, 0.9);
  eq(sim.lastZAuthority, { declared: 0.9, applied: 0.9, source: 'CLIENT' }, '★★ 高于 last(0)的新声明不是回声 ⇒ 照旧采纳(WS-FND-147 的 FND147-5 口径)');
  eq(body(sim).z, 0.9, '真的写进刚体');
});

test('FND286-11 同名重入(重连 / 读档重建)重置标记:新一轮的声明不继承上一轮的「偏高」判定', () => {
  const reentered = markedSim();
  reentered.addPlayer('p1', 15.5, 15.5);
  reentered.applyPlayerMove('p1', 15.5, 15.5, 3);
  eq(reentered.lastZAuthority, { declared: 3, applied: 3, source: 'CLIENT' }, '★ addPlayer 重入后标记已清:声明 3 照旧采纳');

  const left = markedSim();
  eq(left.removePlayer('p1'), true, '前置:玩家离场');
  left.addPlayer('p1', 15.5, 15.5);
  left.applyPlayerMove('p1', 15.5, 15.5, 3);
  eq(left.lastZAuthority, { declared: 3, applied: 3, source: 'CLIENT' }, '★ 离场再进:同样不继承标记');
});

/* ══════════════════ (i) setPlayerPos:传送 = 落到目标格地面(可独立回退的一块) ══════════════════ */

test('FND286-12 ★ setPlayerPos 落到目标格地面:z=gz、vz=0,没有客户端也不在平地上空下坠', () => {
  const sim = settledOnPlateau(5.5, 5.5);
  sim.setPlayerPos('p1', 15.5, 15.5);
  eq(body(sim).z, 0, '★ 搬家当下 z = 目标格 gz(0)(修前 2:悬在平地上空)');
  eq(body(sim).vz, 0, '★ vz = 0');

  const zs: number[] = [body(sim).z];
  for (let i = 0; i < TICKS_5S; i += 1) {
    sim.tick();
    zs.push(body(sim).z);
  }
  eq(zs.filter((z) => z !== 0).length, 0, '★ 没有任何客户端报文:5 秒内 z 恒为 0(修前约 15 帧的无谓下坠)');

  eq(sim.applyPlayerMove('p1', 15.5, 15.5, 0), true, '前置:报文被接受');
  eq(sim.lastZAuthority, { declared: 0, applied: 0, source: 'CLIENT' }, '★ zSeen 同步到新 z:搬家带来的 z 变化不被误读成「物理动过 z」');

  const stair = settledOnPlateau(5.5, 5.5);
  stair.setPlayerPos('p1', 19.5, 19.5);
  eq(body(stair).z, 1, '落点 gz=1 的低台阶格:z = 1');
  const trench = settledOnPlateau(5.5, 5.5);
  trench.setPlayerPos('p1', 19.5, 21.5);
  eq(body(trench).z, 0, '落点 gz=-1 的深沟格:z = 0(冻结层硬钳 ≥ 0,不写负数)');
});

test('FND286-13 起跳中被传送:竖直速度一并清掉,落在目标格地面,不再继续上升', () => {
  const sim = bareSim();
  sim.addPlayer('p1', 15.5, 15.5);
  for (let i = 0; i < 5; i += 1) sim.tick();
  eq(sim.tryPlayerJump('p1').jumped, true, '前置:起跳成功');
  for (let i = 0; i < 3; i += 1) sim.tick();
  eq(Math.sign(body(sim).vz), 1, '前置:仍在上升(vz > 0)');

  sim.setPlayerPos('p1', 17.5, 15.5);
  eq(body(sim).z, 0, '★ 搬家当下 z = 0');
  eq(body(sim).vz, 0, '★ vz 被清零(漏掉则刚体带着上升速度继续往上冲)');
  const zs: number[] = [];
  for (let i = 0; i < TICKS_2S; i += 1) {
    sim.tick();
    zs.push(body(sim).z);
  }
  eq(zs.filter((z) => z !== 0).length, 0, '★ 之后 2 秒 z 恒为 0');
});

test('FND286-14 标记只在「落点比原高度低」时置:上升传送 / 同高传送后,客户端报的新高度照旧采纳', () => {
  const up = plateauSim();
  up.addPlayer('p1', 15.5, 15.5);
  for (let i = 0; i < 5; i += 1) up.tick();
  up.setPlayerPos('p1', 5.5, 5.5);
  eq(body(up).z, 2, '上升传送:搬家当下 z = 落点 gz(2)');
  up.applyPlayerMove('p1', 5.5, 5.5, 3);
  eq(up.lastZAuthority, { declared: 3, applied: 3, source: 'CLIENT' }, '★ 上升传送不置标记:声明 3 是新高度,照旧采纳(owner 契约口径)');

  const same = plateauSim();
  same.addPlayer('p1', 15.5, 15.5);
  for (let i = 0; i < 5; i += 1) same.tick();
  same.setPlayerPos('p1', 17.5, 15.5);
  same.applyPlayerMove('p1', 17.5, 15.5, 0.9);
  eq(same.lastZAuthority, { declared: 0.9, applied: 0.9, source: 'CLIENT' }, '★ 同高传送(0 → 0)不置标记:声明 0.9 照旧采纳');
});

report('WS-FND-286');

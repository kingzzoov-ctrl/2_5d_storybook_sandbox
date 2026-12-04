/**
 * WS-FND-335 —— G39:权威帧回喂预测 z(只向下追随),落地后卡住的预测 z 必须回到权威 z。
 *
 * ## 病灶
 *
 * `LocalPredictor.onRejected` 把拒收回执里的 `corrected.z`(滞空瞬间的权威高度)写进 `predicted`;
 * 此后 `onAuthoritative` 的 IGNORE 分支(预测与重演结果同在 x/y 死区内)不动 `predicted`,
 * `reconcile` 又只比 x / y ⇒ z 没有任何回喂路径。站着不动或贴崖面走不动时(恰好是 IGNORE 分支),
 * 预测 z 卡在滞空高度(真页面 0.809 / 0.882),落地后权威 z 回到 0,预测 z 仍在,上行照发该 z。
 * SMOOTH / SNAP 分支以权威 z 为重演起点(`resimulate(authoritative, ...)`),本来就会顺带修好 z,所以只有 IGNORE 卡。
 *
 * ## 修法(只向下,不向上)
 *
 * IGNORE 分支里:权威 z 是有限数且低于预测 z ⇒ 预测 z 降到权威 z。不向上追随:
 * 探针读数(`clientchain_zprobe3.mts` / `zprobe4.mts`,findings 节 9 / 13)里双向跟随在落崖 + 下行滞后的场景下
 * 会把落地后滞后的高 z 当「客户端新高度」交给服务端(`world_sim.ts` 的 z 采纳段对滞后回声无防护),比现状更差;
 * 只向下的读数在 10 个有差异的行里 9 行不劣于现状。
 *
 * ## 判据分工
 *
 *   1~6 `LocalPredictor` 单测:卡住的 z 回到权威 / 不向上追随 / 逐级下降不回弹 / 非有限 z 不污染 / x、y 与队列不动 / SNAP 分支原样;
 *   7~8 真 `RoomRuntime.applyMove` + 真 `LocalPredictor`(跳跃 / 落崖两个场景,各代发一次拒收回执):
 *       末拍预测 z 回到 0、落地后服务端 z 没被抬起、没有非 OK 包;
 *   9   源码钉。
 *
 * ⚠️ 诚实边界:7~8 里下行滞后为 0(客户端每拍直接读当拍权威);拒收回执由本测试按 `room.ts` 的形状代发
 *    (`corrected.z` = 当时权威 z),不是真被拒;落崖是直接写物理刚体高度,不是真走下悬崖。
 *    下行滞后 ≥ 1 拍时服务端落地后抬起刚体是**既有**缺口(不改任何代码也出现,findings 节 9 / 13),不在本套件断言范围,
 *    CR 方向见 findings(`server/**` 不在本车道所有权内)。
 *
 * 运行:`tsx tests/WS-FND-335-predicted-z-feedback.test.ts`(Node 22 不能直接跑 .ts)
 */

import { test, ok, eq, report } from '../shared/testing/harness.ts';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assemble } from '../server/src/index.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { SPAWN_POINT } from '../shared/world/overworld.ts';
import { TICK_HZ } from '../shared/types/physics.ts';
import { LocalPredictor } from '../client/src/net/predictor.ts';
import { ReconcileAction } from '../client/src/net/prediction.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const predictorCode = strip(readFileSync(join(ROOT, 'client/src/net/predictor.ts'), 'utf8').replace(/\r\n/g, '\n'));

const AT = { x: 10, y: 10 };
const idle = (seq: number): { seq: number; moveX: number; moveY: number; jump: boolean } => ({ seq, moveX: 0, moveY: 0, jump: false });

/* ═══════════════════════════ 1~6 LocalPredictor 单测 ═══════════════════════════ */

test('FND335-1 ★★ 拒收回执把预测 z 写成 0.61 后,权威已落地(z=0)的帧到了 ⇒ 预测 z 回到 0(修前卡在 0.61)', () => {
  const p = new LocalPredictor({ x: AT.x, y: AT.y, z: 0 });
  p.step(idle(1));
  eq(p.onRejected({ seq: 1, corrected: { x: AT.x, y: AT.y, z: 0.61 } }), true, '前置:回执重锚成功');
  eq(p.pos.z, 0.61, '前置:预测 z 被回执写成 0.61');
  p.step(idle(2));
  const r = p.onAuthoritative({ x: AT.x, y: AT.y, z: 0, ackedSeq: 1 });
  eq(r.action, ReconcileAction.IGNORE, '前置:x / y 一致 ⇒ IGNORE 分支(卡 z 的恰是这条)');
  eq(p.pos.z, 0, '★★ 权威 z = 0 ⇒ 预测 z 回到 0');
  eq(p.renderPos.z, 0, '渲染位置的 z 同步(视觉偏移的 z 恒为 0)');
});

test('FND335-2 ★ 负对照:预测 z 低于权威 z 时不向上追随(IGNORE 分支只降不升)', () => {
  const p = new LocalPredictor({ x: AT.x, y: AT.y, z: 0 });
  p.step(idle(1));
  const r = p.onAuthoritative({ x: AT.x, y: AT.y, z: 0.5, ackedSeq: 0 });
  eq(r.action, ReconcileAction.IGNORE, '前置:IGNORE 分支');
  eq(p.pos.z, 0, '★ 权威 z = 0.5 高于预测 z = 0 ⇒ 不动(双向跟随会变成 0.5,探针里更差)');
});

test('FND335-3 ★ 逐级下降且不回弹:权威 z 0.3 ⇒ 预测 0.3;随后权威 z 0.5(滞后 / 乱序的高值)⇒ 仍是 0.3', () => {
  const p = new LocalPredictor({ x: AT.x, y: AT.y, z: 0 });
  p.step(idle(1));
  p.onRejected({ seq: 1, corrected: { x: AT.x, y: AT.y, z: 0.61 } });
  p.step(idle(2));
  p.onAuthoritative({ x: AT.x, y: AT.y, z: 0.3, ackedSeq: 1 });
  eq(p.pos.z, 0.3, '权威 z = 0.3 ⇒ 降到 0.3');
  p.step(idle(3));
  p.onAuthoritative({ x: AT.x, y: AT.y, z: 0.5, ackedSeq: 2 });
  eq(p.pos.z, 0.3, '★ 随后权威 z = 0.5 ⇒ 不再抬高');
  p.step(idle(4));
  p.onAuthoritative({ x: AT.x, y: AT.y, z: 0, ackedSeq: 3 });
  eq(p.pos.z, 0, '落地 ⇒ 0');
});

test('FND335-4 ★ 非有限的权威 z(NaN / ±Infinity)不污染预测 z', () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const p = new LocalPredictor({ x: AT.x, y: AT.y, z: 0 });
    p.step(idle(1));
    p.onRejected({ seq: 1, corrected: { x: AT.x, y: AT.y, z: 0.61 } });
    p.step(idle(2));
    const r = p.onAuthoritative({ x: AT.x, y: AT.y, z: bad, ackedSeq: 1 });
    eq(r.action, ReconcileAction.IGNORE, `前置:z = ${String(bad)} 时 x / y 仍一致 ⇒ IGNORE(reconcile 不比 z)`);
    eq(p.pos.z, 0.61, `★ 权威 z = ${String(bad)} ⇒ 预测 z 保持 0.61,不变成非有限数`);
  }
});

test('FND335-5 回喂只动 z:x / y、待确认队列、视觉偏移不受影响', () => {
  const p = new LocalPredictor({ x: AT.x, y: AT.y, z: 0.4 });
  for (let seq = 1; seq <= 3; seq += 1) p.step({ seq, moveX: 1, moveY: 0, jump: false });
  const before = p.pos;
  eq(p.pendingCount, 3, '前置:3 条待确认');
  const r = p.onAuthoritative({ x: AT.x, y: AT.y, z: 0, ackedSeq: 0 });
  eq(r.action, ReconcileAction.IGNORE, '前置:重演与预测同在死区内 ⇒ IGNORE');
  eq(p.pos.z, 0, '★ z 降到权威值');
  eq(p.pos.x, before.x, 'x 不动');
  eq(p.pos.y, before.y, 'y 不动');
  eq(p.pendingCount, 3, '待确认队列不动(ackedSeq = 0 剪不掉 seq 1~3)');
  eq(p.renderPos.x, p.pos.x, '没有产生视觉偏移');
});

test('FND335-6 SNAP 分支原样:位置差大 ⇒ 吸附到权威(含 z,不论高低);本修法不碰它', () => {
  const p = new LocalPredictor({ x: AT.x, y: AT.y, z: 0 });
  p.step(idle(1));
  const r = p.onAuthoritative({ x: AT.x + 10, y: AT.y, z: 0.3, ackedSeq: 0 });
  eq(r.action, ReconcileAction.SNAP, '前置:10 格差 ⇒ SNAP');
  eq([p.pos.x, p.pos.y, p.pos.z], [AT.x + 10, AT.y, 0.3], '★ SNAP 吸附到权威位置与权威 z(向上也跟,这是既有行为)');
  eq(p.pendingCount, 0, 'SNAP 清队列(既有行为)');
});

/* ═══════════════════════════ 7~8 真服务端 + 真预测器 ═══════════════════════════ */

const FRAME_MS = 1000 / TICK_HZ;

interface Row { n: number; az: number; pz: number; accepted: boolean }
interface Run { rows: Row[]; peak: number; peakN: number; landN: number; injected: boolean }

/**
 * 一个场景 130 拍:`jump` = n = 10 起跳;`cliff` = n = 10 直接把刚体抬到 z = 3(无顶点的纯下落)。
 * 刚体在空中(权威 z > 0.05)的那一拍代发一次拒收回执(`corrected` = 当时权威位置),之后一路向 +x 走到 n = 100。
 * 下行滞后为 0:客户端第 n 拍读的就是第 n 拍的权威(见文件头的诚实边界)。
 */
function runScenario(kind: 'jump' | 'cliff'): Run {
  const fc = fixedClock(1_700_000_000_000);
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null, mobs: false, clock: fc.clock });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  rt.join({ userId: 'p1' });
  sim.addPlayer('p1', SPAWN_POINT.x + 0.5, SPAWN_POINT.y + 0.5);
  rt.step(null);
  sim.advance(1);
  const start = sim.playerPosition('p1')!;
  const pr = new LocalPredictor({ x: start.x, y: start.y, z: start.z });
  const injectAt = kind === 'jump' ? 14 : 12;
  const rows: Row[] = [];
  let seq = 0;
  let injected = false;
  for (let n = 0; n < 130; n += 1) {
    fc.advance(FRAME_MS);
    rt.step(null);
    if (kind === 'cliff' && n === 10) {
      const b = sim.physics.bodies.get('p1') as unknown as { z: number; vz: number };
      b.z = 3;
      b.vz = 0;
    }
    const tick = rt.state.meta.tick;
    const auth = sim.playerPosition('p1')!;
    pr.onAuthoritative({ x: auth.x, y: auth.y, z: auth.z, ackedSeq: seq });
    seq += 1;
    const jump = kind === 'jump' && n === 10;
    pr.step({ seq, moveX: n < 100 ? 1 : 0, moveY: 0, jump });
    const authNow = sim.playerPosition('p1')!;
    if (n === injectAt && authNow.z > 0.05) {
      injected = pr.onRejected({ seq, corrected: { x: authNow.x, y: authNow.y, z: authNow.z } });
    }
    const p = pr.pos;
    const v = rt.applyMove('p1', { tick, x: p.x, y: p.y, z: p.z, jump });
    const after = sim.playerPosition('p1')!;
    rows.push({ n, az: after.z, pz: p.z, accepted: v.allowed === true });
  }
  const peak = Math.max(...rows.map((r) => r.az));
  const peakN = rows.findIndex((r) => r.az === peak);
  const landN = rows.findIndex((r, i) => i > peakN && r.az <= 0.001);
  return { rows, peak, peakN, landN, injected };
}

function checkScenario(kind: 'jump' | 'cliff', minPeak: number): void {
  const r = runScenario(kind);
  ok(r.peak > minPeak, `前置:真的滞空了(峰值权威 z = ${r.peak.toFixed(3)} > ${minPeak})`);
  ok(r.landN > r.peakN, `前置:之后落地了(落地拍 ${r.landN})`);
  eq(r.injected, true, '前置:空中那一拍的拒收回执真的重锚了(预测 z 被写成滞空高度)');
  const post = r.rows.filter((row) => row.n > r.landN);
  ok(post.length > 50, `前置:落地后还有足够多的拍可观察(${post.length})`);
  eq(r.rows[r.rows.length - 1]!.pz <= 0.001, true, `★★ 末拍预测 z 回到 0(实测 ${r.rows[r.rows.length - 1]!.pz.toFixed(4)};修前卡在滞空高度)`);
  eq(post.filter((row) => row.pz > 0.001).length, 0, '★★ 落地后没有一拍预测 z 仍高于 0(修前整段 ≥ 100 拍都卡着)');
  eq(post.filter((row) => row.az > 0.001).length, 0, '★ 落地后服务端刚体 z 没被抬起过');
  eq(post.filter((row) => !row.accepted).length, 0, '★ 落地后没有被拒的包(AC / 世界拒收都是 0)');
}

test('FND335-7 ★★★ 真服务端 + 真预测器 · 跳跃:空中被重锚的预测 z 在落地后回到 0,服务端 z 不被抬起', () => {
  checkScenario('jump', 0.5);
});

test('FND335-8 ★★★ 真服务端 + 真预测器 · 落崖(无顶点纯下落):同上', () => {
  checkScenario('cliff', 2.5);
});

/* ═══════════════════════════ 9 源码钉 ═══════════════════════════ */

test('FND335-9 源码钉:IGNORE 分支里恰一处「有限 且 低于预测 z ⇒ 降到权威 z」;onRejected 写 corrected.z 的既有行为未动', () => {
  eq((predictorCode.match(/Number\.isFinite\(pose\.z\) && pose\.z < this\.predicted\.z/g) ?? []).length, 1,
    '★ 回喂条件恰好一处(有限 + 只向下)');
  const i = predictorCode.indexOf('Number.isFinite(pose.z) && pose.z < this.predicted.z');
  const ignoreTail = predictorCode.slice(i, predictorCode.indexOf('return r;', i) + 'return r;'.length);
  ok(/return r;$/.test(ignoreTail) && !ignoreTail.includes('SNAP') && !ignoreTail.includes('SMOOTH'),
    '★ 回喂在 IGNORE 分支的收尾处(SNAP / SMOOTH 两个分支之后、最后一个 return 之前)');
  ok(/this\.predicted = \{ x: c\.x, y: c\.y, z \};/.test(predictorCode), 'onRejected 仍把 corrected.z 写进预测(WS-FND-300-b 钉着)');
});

report('WS-FND-335');

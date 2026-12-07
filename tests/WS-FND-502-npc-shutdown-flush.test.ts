/**
 * WS-FND-502 · a7impl 步 1:优雅关服给居民库补一次终存(`Assembled.npcFlush` → `NpcLive.flush` → 内核 `flush`)。
 *
 * ## 修前的缺口(读码 + 本套在基线树上跑出的读数)
 * ```text
 *   内核 `flush(nowMs)` 无条件把所有在世居民落库一次,但全仓 `server/src`、`scripts` 里没有任何调用点;
 *   居民平时只在 `maybePersist` 的节拍上落库(≥ 15 s 且位移 ≥ 8 格 / 满 60 s / 升级),
 *   所以「最后一个节拍落盘点之后」居民走过的路、攒下的经验,在优雅关服时全丢,重启后居民回到更早的位置。
 * ```
 *
 * ## 修法
 * ```text
 *   NpcLive.flush()           内核 flush(本层 clockMs)
 *   Assembled.npcFlush        index.ts 装配层把 live.flush 交出来(设计图 / 空世界 / 无库 ⇒ 恒为可调用的空函数)
 *   shutdownServer(..., npcFlush)  在 runtime.close() 之前调(顺序与抛错兜底见 503)
 * ```
 *
 * ## 守的是(玩家能感知的量 = 重启后居民站在哪)
 *   1  夹具前置:世界帧数对应的内核钟低于节拍下限(15 s),且关服时刻已有居民离开出生点
 *   2  ★ 传 npcFlush:同库二次装配,每位居民的下行位置逐位等于关服那一刻
 *   3  对照组(不传 npcFlush):读回位置与关服那一刻不同 ⇒ 第 2 条的绿不是夹具里「居民根本没落后于库」的假绿
 *   4  无库 / 非主世界装配里 `npcFlush` 也是函数且不抛
 *   5  flush 不改在线位置,且重复调用幂等
 *
 * 运行:`tsx tests/WS-FND-502-npc-shutdown-flush.test.ts`(只用 `/tmp/a7impl_502_*` 下的临时库)
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble, shutdownServer } from '../server/src/index.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { NPC_PERSIST_MIN_GAP_MS, NPC_TICK_HZ, NPC_TICK_MS } from '../server/src/npc/npc_sim.ts';
import { TICK_HZ } from '../shared/types/physics.ts';
import { POS_SCALE } from '../shared/types/wire.ts';

const T0 = 1_700_000_000_000;
const TMP_ROOT = mkdtempSync('/tmp/a7impl_502_');
let dbSeq = 0;
const freshPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

/** 世界帧数。内核每 `TICK_HZ / NPC_TICK_HZ` 个世界帧走一拍;这个数对应的内核钟必须低于 `NPC_PERSIST_MIN_GAP_MS`。 */
const FRAMES = 400;
const KERNEL_MS = (FRAMES * NPC_TICK_HZ / TICK_HZ) * NPC_TICK_MS;

type Pos = { id: string; x: number; y: number };

function boot(path: string): { a: ReturnType<typeof assemble>; sim: WorldSim } {
  const a = assemble({ overworld: true, mobs: false, dbPath: path, clock: fixedClock(T0) });
  const sim = a.host as unknown as WorldSim;
  a.runtime.join({ userId: 'p1' });
  const h = OVERWORLD_NPCS[0]!.home;
  sim.setPlayerPos('p1', h.x + 0.5, h.y + 0.5);
  return { a, sim };
}

function drive(sim: WorldSim, frames: number): void {
  for (let i = 0; i < frames; i += 1) sim.tick();
}

function wirePos(sim: WorldSim): Pos[] {
  const p = sim.npcWirePositions();
  if (p === null) throw new Error('npcWirePositions 为 null:居民内核没接上');
  return p;
}

const noStop = async (): Promise<void> => { /* 没有传输层 */ };

type Outcome<T> = { ok: true; value: T } | { ok: false; error: string };
async function capture<T>(fn: () => Promise<T>): Promise<Outcome<T>> {
  try { return { ok: true, value: await fn() }; } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 开主世界落盘 → 跑 FRAMES 帧 → 记关服时刻位置 → 关服(`useFlush` 决定传不传 npcFlush)→ 同库重装配读回位置。 */
async function runScenario(useFlush: boolean): Promise<{ before: Pos[]; after: Pos[] }> {
  const path = freshPath();
  const first = boot(path);
  drive(first.sim, FRAMES);
  const before = wirePos(first.sim);
  const r = await shutdownServer(first.a.runtime, noStop, undefined, useFlush ? first.a.npcFlush : undefined);
  if (r.closeError !== null) throw new Error(`前置:终存应无错,实际 ${r.closeError}`);
  const second = boot(path);
  const after = wirePos(second.sim);
  await shutdownServer(second.a.runtime, noStop);
  return { before, after };
}

/** 开主世界落盘 → 跑 FRAMES 帧 → 连调两次 npcFlush,读前 / 中 / 后三份位置,再接着跑一段确认内核没被冲坏。 */
async function runIdempotent(): Promise<{ before: Pos[]; once: Pos[]; twice: Pos[]; later: Pos[] }> {
  const first = boot(freshPath());
  drive(first.sim, FRAMES);
  const before = wirePos(first.sim);
  first.a.npcFlush();
  const once = wirePos(first.sim);
  first.a.npcFlush();
  const twice = wirePos(first.sim);
  drive(first.sim, 64);
  const later = wirePos(first.sim);
  await shutdownServer(first.a.runtime, noStop);
  return { before, once, twice, later };
}

const withFlush = await capture(() => runScenario(true));
const control = await capture(() => runScenario(false));
const idem = await capture(runIdempotent);

const movedFromHome = (ps: readonly Pos[]): number =>
  ps.filter((p) => {
    const d = OVERWORLD_NPCS.find((n) => n.id === p.id);
    return d !== undefined && (p.x !== d.home.x || p.y !== d.home.y);
  }).length;
/**
 * 居民落库的位置精度:内核写 brain 时 `r2` 舍到 0.01(单轴最大误差 0.005),读回后再过一次线上定点量化(最大 1 / POS_SCALE)。
 * 所以走动过的居民「逐位相等」天然做不到;判据比的是距离,容差就是这两项之和。
 */
const SAVE_TOL = 0.005 + 1 / POS_SCALE;
/** 两份位置表里「某一轴偏差超过 tol」的居民数(`tol = 0` 即逐位比较)。 */
const diffCount = (a: readonly Pos[], b: readonly Pos[], tol = 0): number =>
  a.filter((p, i) => b[i] === undefined || b[i]!.id !== p.id || Math.abs(b[i]!.x - p.x) > tol || Math.abs(b[i]!.y - p.y) > tol).length;
/** 两份位置表里单个居民的最大轴向偏差。 */
const maxDev = (a: readonly Pos[], b: readonly Pos[]): number =>
  a.reduce((m, p, i) => (b[i] === undefined ? Infinity : Math.max(m, Math.abs(b[i]!.x - p.x), Math.abs(b[i]!.y - p.y))), 0);
const need = <T>(o: Outcome<T>, what: string): T => {
  if (!o.ok) throw new Error(`${what} 场景抛错:${o.error}`);
  return o.value;
};

test('FND502-0 前置:世界帧数对应的内核钟低于节拍下限(窗口里不会有居民走到节拍落盘)', () => {
  ok(KERNEL_MS < NPC_PERSIST_MIN_GAP_MS, `内核钟 ${KERNEL_MS} ms 应 < NPC_PERSIST_MIN_GAP_MS ${NPC_PERSIST_MIN_GAP_MS}`);
});

test('FND502-1 前置:关服时刻已有居民离开出生点(否则「读回 = 关服时刻」是空话)', () => {
  const s = need(withFlush, '传 flush');
  ok(s.before.length === OVERWORLD_NPCS.length, `居民数应为 ${OVERWORLD_NPCS.length},实测 ${s.before.length}`);
  const moved = movedFromHome(s.before);
  ok(moved >= 3, `关服时刻离开出生点的居民应 ≥ 3,实测 ${moved}`);
});

test('FND502-2 ★ 传 npcFlush:同库二次装配,每位居民读回位置与关服那一刻只差存档精度(修前:回到更早的节拍落盘点,差好几格)', () => {
  const s = need(withFlush, '传 flush');
  const bad = diffCount(s.before, s.after, SAVE_TOL);
  eq(bad, 0, `读回偏差超过存档精度 ${SAVE_TOL} 的居民数(修前应 > 0)`);
  ok(maxDev(s.before, s.after) <= SAVE_TOL, `最大轴向偏差 ${maxDev(s.before, s.after)} 应 ≤ ${SAVE_TOL}`);
});

test('FND502-3 对照组:不传 npcFlush ⇒ 读回位置远离关服时刻(窗口真实存在,第 2 条不是假绿)', () => {
  const c = need(control, '对照');
  const w = need(withFlush, '传 flush');
  eq(JSON.stringify(c.before), JSON.stringify(w.before), '两个场景的关服时刻位置相同(夹具确定性)');
  const far = diffCount(c.before, c.after, 100 * SAVE_TOL);
  ok(far >= 1, `不终存时应有居民读回旧位置(偏差 > ${100 * SAVE_TOL}),实测 ${far} 位,最大偏差 ${maxDev(c.before, c.after)}`);
  ok(maxDev(c.before, c.after) > 100 * SAVE_TOL, `对照组最大偏差 ${maxDev(c.before, c.after)} 应远大于存档精度 ${SAVE_TOL}`);
});

test('FND502-4 无库 / 非主世界装配里 npcFlush 也是函数且调用不抛', () => {
  const memOverworld = assemble({ overworld: true, mobs: false, memory: true, db: null, archiveSink: null });
  const plain = assemble({ sizeCells: 16, mobs: false, memory: true, db: null, archiveSink: null });
  for (const [name, a] of [['内存主世界', memOverworld], ['空世界', plain]] as const) {
    eq(typeof a.npcFlush, 'function', `${name}:Assembled.npcFlush 是函数`);
    let threw = '';
    try { a.npcFlush(); a.npcFlush(); } catch (e) { threw = e instanceof Error ? e.message : String(e); }
    eq(threw, '', `${name}:连调两次不抛`);
    a.runtime.close();
  }
});

test('FND502-5 flush 不改在线位置、重复调用幂等,之后内核照常走', () => {
  const s = need(idem, '幂等');
  eq(JSON.stringify(s.once), JSON.stringify(s.before), '第一次 flush 不改在线位置');
  eq(JSON.stringify(s.twice), JSON.stringify(s.once), '第二次 flush 不改在线位置');
  ok(s.later.length === OVERWORLD_NPCS.length, 'flush 之后接着跑,居民名册完整');
  ok(diffCount(s.twice, s.later) >= 1, 'flush 之后内核仍在走(位置会变)');
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-502');

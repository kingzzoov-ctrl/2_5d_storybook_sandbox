/**
 * WS-FND-251 · 居民被搭话时站住(V6「活的居民」收尾):玩家 `NPC_TALK` 成功后,那位居民原地站住 `NPC_TALK_HOLD_MS`。
 *
 * 修前:`NPC_TALK` 只读居民位置、不通知内核,居民照常巡逻 / 采集 / 打怪。玩家点开对话框读台词的那几秒里,
 * 对方在屏幕上走开了 ⇒ 说话对象和提示卡里的名字不在一处,而且没有任何东西会红(判距、回执、台词都对)。
 *
 * 守的是「玩家屏幕上多了什么」:
 *   内核  1 engage:认得的居民 ⇒ true,不认得 / 时间不是有限数 ⇒ false 且什么都不改
 *         2 站住:`engage` 之后 `NPC_TALK_HOLD_MS` 内每一拍位置逐位不变(对照:没搭话的同一位居民在这段时间里走了 ≥ 1 格)
 *         3 到点放行:站住期满后又会走(不是被永久钉死)
 *         4 需求照常衰减:站住不等于冻结时间,饥饿 / 精力与没搭话的对照逐位相同
 *         5 重新计时不叠加:站住 1 秒时再被搭话 ⇒ 从那一刻起再站 `NPC_TALK_HOLD_MS`(不是 1 + 8 + 7)
 *         6 只站被搭话的那一位:其余居民照走
 *   适配器 7 `NpcLive.engage(npcId)` 接内核自己的钟:站住 `NPC_TALK_HOLD_MS`,不认得的 id ⇒ false
 *   世界  8 真主世界:搭话成功 ⇒ 下行里那位居民 7 秒内一格不动、期满后继续走,其余居民照走
 *         9 搭话被拒(报文里写的不是最近的那位)⇒ 整个下行与「没搭话」逐字节相同(拒绝零副作用)
 *   补牙 10 站住期间内核被重新 load 一次 ⇒ 仍站到期满(load 不清零站住状态)
 *        11 站住期间不决策:端口的找资源 / 找怪调用数为 0(对照 > 0),不只是不挪步
 *        12 `npc_talk` 只在成功出口通知居民:成功恰好 1 次、六种拒绝 0 次、host / 口子缺席照常成功
 *        13 `WorldSim.npcEngage`:没挂 ⇒ false;挂了原样转给活 NPC;摘掉又是 false
 *        14 站住的边界精确到拍:期满前一拍仍不决策、期满当拍就恢复决策(`<` 与 `<=` 只差一拍)
 *
 * 运行:`tsx tests/WS-FND-251-npc-talk-hold.test.ts`
 */
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { npcTalk } from '../server/src/net/actions/npc_talk.ts';
import { decodeNpcFrame } from '../shared/net/delta.ts';
import { TICK_HZ } from '../shared/types/physics.ts';
import { NPCS, NPC_TALK_RADIUS, setActiveNpcs, type NpcDef } from '../server/src/npc/defs.ts';
import { createNpcLive, type NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import {
  NPC_TALK_HOLD_MS,
  NPC_TICK_MS,
  createNpcSim,
  seedNpcsFromDefs,
  type NpcWorldPort,
} from '../server/src/npc/npc_sim.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';

const ROOM = 'r_fnd251';
const T0 = 1_000_000;
const HOLD_S = NPC_TALK_HOLD_MS / 1000;
const SIZE = 160;
const TOWN = { x: 80, y: 80 };

/** 六位居民站在镇心周围;id 不在真名册里也行(职业走 id 哈希兜底)。 */
const DEFS: readonly NpcDef[] = [
  ['npc_t_c', 80, 86], ['npc_t_a', 76, 78], ['npc_t_f', 80, 72],
  ['npc_t_b', 84, 82], ['npc_t_e', 86, 76], ['npc_t_d', 74, 84],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number },
  lines: ['一', '二', '三'],
}));

const PLAYERS = [{ id: 'p1', x: 80, y: 80 }];

/** 只给内核五个读口 + 「没有」的采集 / 狩猎 / 配方:这一刀只关心巡逻与站住。 */
function port(): NpcWorldPort {
  return {
    mapSize: () => SIZE,
    townCenter: () => TOWN,
    townRadius: () => 20,
    players: () => PLAYERS,
    blocked: (x, y) => x < 0 || y < 0 || x >= SIZE || y >= SIZE,
    nearestResource: () => null,
    harvest: () => null,
    nearestMob: () => null,
    hunt: () => ({ won: false, drops: [], xp: 0, hpLossRatio: 0 }),
    recipes: () => [],
    foodValue: () => 0,
  };
}

function rig(seed: number, p: NpcWorldPort = port(), defs: readonly NpcDef[] = DEFS) {
  const store = createMemoryLivingWorldStore();
  seedNpcsFromDefs(store, defs, ROOM, mulberry32(seed), () => []);
  const sim = createNpcSim(store, p);
  sim.load(ROOM, T0);
  return { sim, rng: mulberry32(seed + 1000), now: T0 };
}
type Rig = ReturnType<typeof rig>;

/** 推进 `seconds` 秒(8Hz 整拍);`each` 在每一拍之后调用,拿到那一拍的时刻。 */
function advance(r: Rig, seconds: number, each?: (now: number) => void): void {
  const n = Math.round((seconds * 1000) / NPC_TICK_MS);
  for (let i = 0; i < n; i += 1) {
    r.now += NPC_TICK_MS;
    r.sim.tick(r.now, r.rng);
    each?.(r.now);
  }
}

const viewOf = (r: Rig, id: string) => r.sim.agentViews().find((a) => a.npcId === id)!;
const posOf = (r: Rig, id: string): { x: number; y: number } => {
  const v = viewOf(r, id);
  return { x: v.x, y: v.y };
};
const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

const WARM_S = 10;

/**
 * 找一位「在站住窗口里确实会走」的居民:对照 rig 预热 `WARM_S` 秒后再走 `HOLD_S` 秒,取位移最大的那一位。
 * 没有这个前提,「站住时没动」可能只是他本来就在歇脚 ⇒ 判据假绿。
 */
function pickMover(seed: number): { id: string; disp: number } {
  const c = rig(seed);
  advance(c, WARM_S);
  const before = new Map(DEFS.map((d) => [d.id, posOf(c, d.id)] as const));
  advance(c, HOLD_S);
  let best = { id: DEFS[0]!.id, disp: -1 };
  for (const d of DEFS) {
    const disp = dist(before.get(d.id)!, posOf(c, d.id));
    if (disp > best.disp) best = { id: d.id, disp };
  }
  return best;
}

const SEED = 5;

test('FND251-1 engage:认得的居民 ⇒ true;不认得 / 时间不是有限数 ⇒ false,且状态哈希一个字不变', () => {
  const r = rig(SEED);
  advance(r, 2);
  const h = r.sim.stateHash();
  eq(r.sim.engage('npc_不存在', r.now), false, '不认得的居民 ⇒ false');
  eq(r.sim.engage(DEFS[0]!.id, Number.NaN), false, '时间是 NaN ⇒ false');
  eq(r.sim.engage(DEFS[0]!.id, Number.POSITIVE_INFINITY), false, '时间是无穷 ⇒ false');
  eq(r.sim.stateHash(), h, '上面三次失败不改任何状态');
  advance(r, 1);
  const hFree = r.sim.stateHash();
  const r2 = rig(SEED);
  advance(r2, 2);
  eq(r2.sim.engage(DEFS[0]!.id, r2.now), true, '认得的居民 ⇒ true');
  advance(r2, 1);
  ok(r2.sim.stateHash() !== hFree, '真的搭话了 ⇒ 之后的状态与「没搭话」不同(否则 engage 是空操作)');
});

test('FND251-2 站住:engage 之后 NPC_TALK_HOLD_MS 内每一拍位置逐位不变;对照(没搭话)同一位居民在这段时间里走了 ≥ 1 格', () => {
  const m = pickMover(SEED);
  ok(m.disp >= 1, `前提:对照里「${m.id}」在 ${HOLD_S} 秒里至少走 1 格(实得 ${m.disp.toFixed(2)})⇒ 否则「没动」可能只是他本来就在歇脚`);
  const r = rig(SEED);
  advance(r, WARM_S);
  const at = posOf(r, m.id);
  const t = r.now;
  eq(r.sim.engage(m.id, t), true, 'engage 成功');
  const drifted: string[] = [];
  advance(r, HOLD_S, (now) => {
    if (now >= t + NPC_TALK_HOLD_MS) return;
    const p = posOf(r, m.id);
    if (p.x !== at.x || p.y !== at.y) drifted.push(`t+${now - t}ms (${p.x},${p.y})`);
  });
  eq(drifted, [], `站住期间位置必须逐位不变(出站拍:${drifted.slice(0, 3).join(' / ')})`);
});

test('FND251-3 到点放行:站住期满后又会走(不是被永久钉死)', () => {
  const m = pickMover(SEED);
  const r = rig(SEED);
  advance(r, WARM_S);
  const t = r.now;
  r.sim.engage(m.id, t);
  advance(r, HOLD_S);
  const resumeAt = posOf(r, m.id);
  advance(r, 6);
  ok(dist(resumeAt, posOf(r, m.id)) >= 0.3, `期满后 6 秒内应当又走动(实得 ${dist(resumeAt, posOf(r, m.id)).toFixed(3)} 格)`);
});

test('FND251-4 需求照常衰减:站住期间饥饿 / 精力 / 社交与「没搭话」的对照逐位相同', () => {
  const m = pickMover(SEED);
  const held = rig(SEED);
  const ctl = rig(SEED);
  advance(held, WARM_S);
  advance(ctl, WARM_S);
  const before = viewOf(held, m.id).needs;
  held.sim.engage(m.id, held.now);
  advance(held, HOLD_S);
  advance(ctl, HOLD_S);
  const a = viewOf(held, m.id).needs;
  const b = viewOf(ctl, m.id).needs;
  ok(a.hunger > before.hunger, `站住期间饥饿在涨(${before.hunger} → ${a.hunger})`);
  near(a.hunger, b.hunger, 1e-9, '饥饿 = 对照');
  near(a.energy, b.energy, 1e-9, '精力 = 对照');
  near(a.socialNeed, b.socialNeed, 1e-9, '社交需求 = 对照');
});

test('FND251-5 重新计时不叠加:站住 1 秒时再被搭话 ⇒ 从那一刻起再站 NPC_TALK_HOLD_MS(不是 1 + 8 + 7,也不是第一次的到点说了算)', () => {
  const m = pickMover(SEED);
  const r = rig(SEED);
  advance(r, WARM_S);
  const t1 = r.now;
  r.sim.engage(m.id, t1);
  advance(r, 1);
  const t2 = r.now;
  const at = posOf(r, m.id);
  r.sim.engage(m.id, t2);
  const drifted: string[] = [];
  advance(r, HOLD_S, (now) => {
    if (now >= t2 + NPC_TALK_HOLD_MS) return;
    const p = posOf(r, m.id);
    if (p.x !== at.x || p.y !== at.y) drifted.push(`t2+${now - t2}ms`);
  });
  eq(drifted, [], '第二次搭话后到 t2 + NPC_TALK_HOLD_MS 之前一直站着(「先到先得」会在 t1 + 8 秒提前放行)');
  advance(r, 4);
  ok(dist(at, posOf(r, m.id)) >= 0.3, '期满后 4 秒内又走动了(「叠加」会多站 7 秒,此时仍被钉住)');
});

test('FND251-6 只站被搭话的那一位:其余居民照走', () => {
  const m = pickMover(SEED);
  const r = rig(SEED);
  advance(r, WARM_S);
  const before = new Map(DEFS.map((d) => [d.id, posOf(r, d.id)] as const));
  r.sim.engage(m.id, r.now);
  advance(r, HOLD_S);
  const others = DEFS.filter((d) => d.id !== m.id);
  const walked = others.filter((d) => dist(before.get(d.id)!, posOf(r, d.id)) >= 1);
  ok(walked.length >= 1, `其余 ${others.length} 位里至少 1 位在这段时间里走了 ≥ 1 格(实得 ${walked.length})`);
});

/* ═════════════════════ 适配器 ═════════════════════ */

const frames = (seconds: number): number => Math.round(seconds * TICK_HZ);

function liveWorld(): NpcLiveWorld {
  return {
    mapSize: () => SIZE,
    townCenter: () => TOWN,
    townRadius: () => 20,
    players: () => PLAYERS,
    blocked: (x, y) => x < 0 || y < 0 || x >= SIZE || y >= SIZE,
  };
}

test('FND251-7 NpcLive.engage:认得的 id ⇒ true 并站住 NPC_TALK_HOLD_MS(内核自己的钟),不认得 ⇒ false', () => {
  /* 对照:同种子不搭话,找出预热 10 秒后 8 秒里走得最远的那位。 */
  const ctl = createNpcLive(liveWorld(), DEFS, ROOM, SEED);
  let f = 0;
  for (; f < frames(WARM_S); f += 1) ctl.tick(f + 1);
  const ctlBefore = ctl.positions();
  for (let i = 0; i < frames(HOLD_S); i += 1) ctl.tick(f + i + 1);
  const ctlAfter = ctl.positions();
  let best = 0;
  let bestD = -1;
  ctlBefore.forEach((p, i) => {
    const d = dist(p, ctlAfter[i]!);
    if (d > bestD) { bestD = d; best = i; }
  });
  ok(bestD >= 1, `前提:对照里有人在 ${HOLD_S} 秒里走 ≥ 1 格(实得 ${bestD.toFixed(2)})`);
  const id = ctlBefore[best]!.id;

  const live = createNpcLive(liveWorld(), DEFS, ROOM, SEED);
  for (f = 0; f < frames(WARM_S); f += 1) live.tick(f + 1);
  eq(live.engage('npc_不存在'), false, '不认得的 id ⇒ false');
  const at = live.positions().find((p) => p.id === id)!;
  eq(live.engage(id), true, '认得的 id ⇒ true');
  const drifted: number[] = [];
  /* 站住 8 秒 = 64 个内核拍 = 256 个快帧;留 1 拍余量,只查前 63 拍(504 帧不到的部分)。 */
  for (let i = 0; i < frames(HOLD_S) - 4; i += 1) {
    live.tick(f + i + 1);
    const p = live.positions().find((q) => q.id === id)!;
    if (p.x !== at.x || p.y !== at.y) drifted.push(i);
  }
  eq(drifted, [], '站住期间位置逐位不变');
});

/* ═════════════════════ 真主世界 ═════════════════════ */

type Rt = ReturnType<typeof assemble>['runtime'];
type Wire = { id: string; x: number; y: number };

function world(seed: number) {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null, worldSeed: seed });
  a.runtime.join({ userId: 'p1' });
  return { rt: a.runtime, sim: a.host as unknown as WorldSim };
}

function run(rt: Rt, seconds: number): void {
  let prev: ReturnType<Rt['cloneState']> | null = null;
  for (let i = 0; i < TICK_HZ * seconds; i += 1) { rt.step(prev); prev = rt.cloneState(); }
}

const wireOf = (rt: Rt): Wire[] => decodeNpcFrame(rt.npcFrame()).npcs.map((n) => ({ id: n.id, x: n.x, y: n.y }));

interface Scenario {
  idx: number;
  id: string;
  before: Wire[];
  talkOk: boolean | null;
  samples: Wire[][];
}

/**
 * 同一个世界种子、预热 20 秒、把玩家摆到第 `k` 个候选居民脚下,然后三选一:
 * `none` 什么都不做 / `talk` 对他发 `NPC_TALK` / `wrong` 发一条写着别人 id 的 `NPC_TALK`(必被拒)。
 * 之后每秒取一次下行位置,共 14 秒。三种模式在预热和摆位上逐帧相同,所以任何差异只能来自那条 `NPC_TALK`。
 */
function scenario(seed: number, k: number, mode: 'none' | 'talk' | 'wrong'): Scenario | null {
  const { rt, sim } = world(seed);
  try {
    run(rt, 20);
    const before = wireOf(rt);
    const me = sim.playerPosition('p1')!;
    const cands = before
      .map((n, i) => ({ n, i }))
      .filter(({ n }) => dist(n, me) <= 40 && before.every((o) => o.id === n.id || dist(o, n) > NPC_TALK_RADIUS + 0.5));
    const c = cands[k];
    if (c === undefined) return null;
    sim.setPlayerPos('p1', c.n.x, c.n.y);
    let talkOk: boolean | null = null;
    if (mode !== 'none') {
      const other = before.find((o) => o.id !== c.n.id)!;
      const r = rt.dispatchAction('p1', RoomAction.NPC_TALK, { npcId: mode === 'talk' ? c.n.id : other.id });
      talkOk = r.ok;
    }
    const samples: Wire[][] = [];
    for (let s = 0; s < 14; s += 1) { run(rt, 1); samples.push(wireOf(rt)); }
    return { idx: c.i, id: c.n.id, before, talkOk, samples };
  } finally {
    setActiveNpcs(NPCS);
  }
}

const WORLD_SEED = 7;

/** 找一位「不搭话时 7 秒里确实在走」的候选(对照),避免「没动」只是他本来就在歇脚。 */
function findWalker(): { k: number; ctl: Scenario } {
  for (let k = 0; k < 6; k += 1) {
    const ctl = scenario(WORLD_SEED, k, 'none');
    if (ctl === null) break;
    const start = ctl.before[ctl.idx]!;
    if (dist(start, ctl.samples[6]![ctl.idx]!) >= 1) return { k, ctl };
  }
  throw new Error('前提不成立:前 6 个候选居民在不搭话时 7 秒里都没走 ≥ 1 格(无法区分「站住」与「本来就没动」)');
}

test('FND251-8 真主世界:搭话成功 ⇒ 那位居民 7 秒内一格不动、期满后继续走,其余居民照走', () => {
  const { k, ctl } = findWalker();
  const a = scenario(WORLD_SEED, k, 'talk')!;
  eq(a.id, ctl.id, '前提:对照与搭话场景挑的是同一位居民');
  eq(a.talkOk, true, 'NPC_TALK 成功');
  const start = a.before[a.idx]!;
  for (let s = 0; s < 7; s += 1) {
    const p = a.samples[s]![a.idx]!;
    eq([p.x, p.y], [start.x, start.y], `第 ${s + 1} 秒:被搭话的居民一格不动(对照里他 7 秒走了 ${dist(start, ctl.samples[6]![ctl.idx]!).toFixed(2)} 格)`);
  }
  const resumed = a.samples.slice(8).some((snap) => dist(start, snap[a.idx]!) >= 0.3);
  ok(resumed, '站住期满(8 秒)后又走动了');
  const others = a.samples[6]!.filter((p, i) => i !== a.idx && dist(a.before[i]!, p) >= 1);
  ok(others.length >= 1, `其余居民照走:7 秒内至少 1 位走了 ≥ 1 格(实得 ${others.length})`);
});

test('FND251-9 搭话被拒(报文里写的不是最近的那位)⇒ 整个下行 14 秒内与「没搭话」逐字相同(拒绝零副作用)', () => {
  const { k, ctl } = findWalker();
  const c = scenario(WORLD_SEED, k, 'wrong')!;
  eq(c.talkOk, false, '前提:这条 NPC_TALK 被拒');
  eq(c.samples, ctl.samples, '被拒的搭话不让任何居民站住:14 秒的下行与对照逐位相同');
});

/* ═════════════════════ 补牙:改坏验证第一轮前就看出没有判据的几处 ═════════════════════ */

test('FND251-10 重新 load 不松手:站住期间内核被 load 一次(换房 / 读档路径),居民仍站到期满', () => {
  const m = pickMover(SEED);
  const r = rig(SEED);
  advance(r, WARM_S);
  r.sim.engage(m.id, r.now);
  const t = r.now;
  advance(r, 2);
  r.sim.load(ROOM, r.now);
  const at = posOf(r, m.id);
  const drifted: string[] = [];
  advance(r, HOLD_S - 2.5, (now) => {
    const p = posOf(r, m.id);
    if (p.x !== at.x || p.y !== at.y) drifted.push(`t+${now - t}ms`);
  });
  eq(drifted, [], 'load 之后到期满之前位置逐位不变(load 把站住状态清零会让他当场走开)');
});

test('FND251-11 站住期间不决策:单居民夹具里端口的找资源 / 找怪调用数为 0;对照(没搭话)同一时段 > 0', () => {
  const lone: readonly NpcDef[] = [DEFS[0]!];
  const calls = { n: 0 };
  const counting = (): NpcWorldPort => ({
    ...port(),
    nearestResource: () => { calls.n += 1; return null; },
    nearestMob: () => { calls.n += 1; return null; },
  });
  const ctl = rig(SEED, counting(), lone);
  advance(ctl, 3);
  calls.n = 0;
  advance(ctl, HOLD_S - 0.5);
  const free = calls.n;
  ok(free > 0, `前提:对照里居民在这段时间里会向端口找资源 / 找怪(实得 ${free} 次)⇒ 否则「0 次」证明不了站住时不决策`);
  const r = rig(SEED, counting(), lone);
  advance(r, 3);
  r.sim.engage(lone[0]!.id, r.now);
  calls.n = 0;
  advance(r, HOLD_S - 0.5);
  eq(calls.n, 0, `站住期间一次决策都不做(对照同一时段 ${free} 次)`);
});

type TalkCtx = Parameters<typeof npcTalk>[0];

function talkCtx(
  at: { x: number; y: number } | null,
  payload: Record<string, unknown>,
  stock: Record<number, number> | null,
  host: unknown,
): TalkCtx {
  const ids = stock === null ? null : Object.keys(stock).map(Number);
  return {
    actorId: 'o',
    action: RoomAction.NPC_TALK,
    payload,
    state: { roomId: 'r_fnd251' },
    host,
    authorize: () => ({ allowed: true }),
    hostPositionOf: () => at,
    itemCountOf: stock === null ? undefined : (_u: string, id: number) => stock[id] ?? 0,
    itemIdsOf: ids === null ? undefined : () => ids,
  } as unknown as TalkCtx;
}

test('FND251-12 npc_talk 只在成功出口通知居民:成功 ⇒ 恰好 1 次 npcEngage(近的那位);各种拒绝 ⇒ 0 次;host / 口子缺席 ⇒ 照常成功', () => {
  const mayor = NPCS[0]!;
  const farmer = NPCS[1]!;
  const calls: string[] = [];
  const host = { npcEngage: (id: string): boolean => { calls.push(id); return true; } };
  const beside = { x: mayor.home.x + 1, y: mayor.home.y };

  const good = npcTalk(talkCtx(beside, { npcId: mayor.id }, {}, host));
  eq(good.kind, 'OK', `前提:站在镇长旁边说话成功(实得 ${good.kind}:${good.reason ?? ''})`);
  eq(calls, [mayor.id], '成功 ⇒ 恰好通知 1 次,且是被搭话的那位');

  const rejected: [string, TalkCtx][] = [
    ['隔着半张地图', talkCtx({ x: 10, y: 10 }, { npcId: mayor.id }, {}, host)],
    ['报文里写的不是最近的那位', talkCtx(beside, { npcId: farmer.id }, {}, host)],
    ['缺 npcId', talkCtx(beside, {}, {}, host)],
    ['没有这个 NPC', talkCtx(beside, { npcId: 'npc_nobody' }, {}, host)],
    ['拿不到权威位置', talkCtx(null, { npcId: mayor.id }, {}, host)],
    ['没有按件库存读口(fail-closed)', talkCtx(beside, { npcId: mayor.id }, null, host)],
  ];
  for (const [why, ctx] of rejected) {
    const out = npcTalk(ctx);
    ok(!out.ok, `前提:${why} ⇒ 被拒(实得 ${out.kind})`);
    eq(calls, [mayor.id], `${why}:被拒的搭话不通知居民(零副作用)`);
  }

  eq(npcTalk(talkCtx(beside, { npcId: mayor.id }, {}, null)).kind, 'OK', 'host 缺席 ⇒ 照常成功');
  eq(npcTalk(talkCtx(beside, { npcId: mayor.id }, {}, {})).kind, 'OK', 'host 在但没有 npcEngage(静态表居民)⇒ 照常成功');
  eq(calls, [mayor.id], '上面两次没有口子可通知,计数不变');
});

test('FND251-13 WorldSim.npcEngage:没挂活 NPC ⇒ false;挂了 ⇒ 转给它(认得 true、不认得 false);摘掉 ⇒ 又是 false', () => {
  const sim = new WorldSim({ sizeCells: 32 });
  eq(sim.npcEngage('a'), false, '没挂活 NPC ⇒ false');
  const asked: string[] = [];
  sim.attachNpcLive({
    tick: () => undefined,
    wirePositions: () => [],
    nearestWire: () => null,
    engage: (id: string): boolean => { asked.push(id); return id === 'a'; },
  });
  eq(sim.npcEngage('a'), true, '认得 ⇒ true');
  eq(sim.npcEngage('b'), false, '不认得 ⇒ false');
  eq(asked, ['a', 'b'], '原样转给活 NPC(不改 id、不多问)');
  sim.attachNpcLive(null);
  eq(sim.npcEngage('a'), false, '摘掉之后 ⇒ false');
});

test('FND251-14 站住的边界精确到拍:期满前一拍仍不决策,期满当拍(t + NPC_TALK_HOLD_MS)就恢复决策', () => {
  const lone: readonly NpcDef[] = [DEFS[0]!];
  const calls = { n: 0 };
  const counting = (): NpcWorldPort => ({
    ...port(),
    nearestResource: () => { calls.n += 1; return null; },
    nearestMob: () => { calls.n += 1; return null; },
  });
  const r = rig(SEED, counting(), lone);
  advance(r, 3);
  r.sim.engage(lone[0]!.id, r.now);
  calls.n = 0;
  const oneTickS = NPC_TICK_MS / 1000;
  advance(r, HOLD_S - oneTickS);
  eq(calls.n, 0, '期满前一拍(t + HOLD − 一拍)仍在站住:端口 0 次调用(早放行一拍会在这里红)');
  advance(r, oneTickS);
  ok(calls.n > 0, '期满当拍(t + HOLD)就恢复决策:端口被问到(用 `<=` 多站一拍会在这里红)');
});

report('WS-FND-251');

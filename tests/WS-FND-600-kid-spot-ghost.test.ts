/**
 * WS-FND-600 · kid 车道:站位表不再收繁衍出的孩子(站位表幽灵)。
 *
 * ## 为什么
 * 孩子会走动之后(WS-FND-586),他在「看得见的位置」(孩子内核的位置表,下行与 `npcNearestWire` 读它)与
 * 「站位表里的床格」(`story_wiring.ts#storySpots`,`npc_talk.ts#nearestStoryNpc` 读它)两处不再是同一个点。
 * 站位表是 WS-FND-360 为「活态内核不收新居民」加的兜底;孩子进了内核之后,这条兜底对孩子只剩副作用:
 * 孩子走开后,玩家站到空床格旁,`nearbyNpc` 仍凭站位表命中「在床格上的孩子」⇒ 看不见的孩子可以搭话。
 * 孩子搭话认人靠「名册(`npcById`)+ 内核实时位置(`npcNearestWire`)」,不靠站位表,所以站位表里不必有孩子。
 *
 * ## 口径
 * ```text
 *   · 出生后:名册(activeNpcs)仍含孩子且排在旧 35 位之后;站位表仍是 16 键、不含孩子、原 16 个站位一个没动
 *   · 孩子走出床格 5 格外后:玩家站到空床格旁搭话被拒(幽灵);站到孩子**实时**位置旁搭话成功
 *   · 源码文本:`applyRoster` 里的 `setStoryWiring` 只灌 `STORY_NPC_SPOTS`,名册那一行仍含孩子
 * ```
 * 夹具同 WS-FND-508:真装配 `assemble({ overworld: true, dbPath })`,农夫 / 渔夫家点旁盖屋、摆两张床、喂食攒亲密度,
 * 第 40 个周期出生一个孩子。孩子走动用「只喂快帧、不拨墙钟」(调度者不到点,不再出生)。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-600-kid-spot-ghost.test.ts`(只用 `/tmp/kid_600_*` 下的临时库)
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble, shutdownServer } from '../server/src/index.ts';
import { SqliteDb } from '../server/src/db/driver.sqlite.ts';
import { createLazyLivingWorldStore } from '../server/src/db/livingworld_lazy_store.ts';
import { RoomAction } from '../server/src/net/room.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { activeNpcs } from '../server/src/npc/defs.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { STORY_NPCS, STORY_NPC_SPOTS } from '../server/src/npc/story_npcs.ts';
import { storySpots } from '../server/src/npc/story_wiring.ts';
import type { NpcLive } from '../server/src/npc/npc_live.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import { readBreedState } from '../server/src/npc/npc_breed.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
/** 从 `head` 起到下一个 `tail`(不含)的片段;锚点不在就返回空串。 */
function between(hay: string, head: string, tail: string): string {
  const i = hay.indexOf(head);
  if (i < 0) return '';
  const j = hay.indexOf(tail, i + head.length);
  return j < 0 ? '' : hay.slice(i, j);
}

const T0 = 1_700_000_000_000;
const IV_MS = 60_000;
const BERRY = 121;
const WALL = 351;
const DOOR = 363;
const BED1 = 517;
const BED2 = 518;
/**
 * 孩子走出床格这么远(格)才算「走开了」。下限:幽灵搭话的站位相对床格角偏 (0.5, 1.0)(约 1.12 格),
 * 要让孩子肯定出了搭话半径 2.5,离床格须超过 2.5 + 1.12 = 3.62;上限:屋内部只有 7×7、孩子被墙困住,
 * 探针实测 1500 个内核拍里离床格最大 4.93,取 5 会几乎够不着。4 夹在两者之间。
 */
const AWAY = 4;
/** 最多喂这么多个内核拍(每拍 4 个快帧)等孩子走开;孩子的巡逻半径是 11 格,远用不到。 */
const MAX_WALK_BEATS = 1500;
/**
 * 走动阶段玩家停在床格正东这么远(格):内核按「离最近玩家是否超过 48 格」分近处 / 远处档,远处档只做摘要模拟、孩子几乎不动,
 * 所以必须在 48 以内;又要在孩子的社交范围(24 格)之外,否则孩子会朝玩家走过去而不是在家点附近巡逻。30 同时满足两头。
 */
const PLAYER_STANDOFF = 30;

const TMP_ROOT = mkdtempSync('/tmp/kid_600_');
const noStop = async (): Promise<void> => { /* 没有传输层 */ };

const OLD35_IDS = [...OVERWORLD_NPCS, ...STORY_NPCS].map((n) => n.id);

type Assembled = ReturnType<typeof assemble>;
interface Rig {
  a: Assembled;
  rt: Assembled['runtime'];
  sim: WorldSim;
  live: NpcLive;
  roomId: string;
  obs: LivingWorldStore;
  clk: { t: number };
}

function boot(path: string, clk: { t: number } = { t: T0 }): Rig {
  const a = assemble({ overworld: true, mobs: false, dbPath: path, clock: { nowMs: () => clk.t } });
  const rt = a.runtime;
  rt.join({ userId: 'p1' });
  const sim = a.host as unknown as WorldSim;
  const live = (sim as unknown as { npcLive: NpcLive }).npcLive;
  const db = rt.db;
  const obs = db instanceof SqliteDb ? createLazyLivingWorldStore(db, () => clk.t) : live.livingStore();
  return { a, rt, sim, live, roomId: rt.state.roomId, obs, clk };
}

/** 推进 n 个拍:每拍墙钟 +60 s,再喂 4 个连续快帧(调度者每拍恰推一个周期)。 */
function beat(r: Rig, n: number): void {
  for (let i = 0; i < n; i += 1) {
    r.clk.t += IV_MS;
    for (let k = 0; k < 4; k += 1) r.sim.tick();
  }
}

/** 只喂快帧、不拨墙钟:孩子内核照走,调度者不到点、不出生。 */
function walkOnly(r: Rig, beats: number): void {
  for (let i = 0; i < beats; i += 1) for (let k = 0; k < 4; k += 1) r.sim.tick();
}

const bredRows = (r: Rig): NpcRow[] =>
  r.obs.listNpcs(r.roomId).filter((x) => readBreedState(x.state).bornAtMs !== undefined);

/** 农夫(148,268)/ 渔夫(153,268)家点旁盖 9×9 闭合屋:内部左上内角 (149,259),517 在 (151,261)、518 在 (153,261)。 */
function buildHouse(sim: WorldSim): void {
  const x0 = 148;
  const y0 = 258;
  const w = 9;
  for (let dy = 0; dy < w; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      const edge = dx === 0 || dy === 0 || dx === w - 1 || dy === w - 1;
      sim.setCell(x0 + dx, y0 + dy, edge ? { obj: WALL, floor: 1, elev: 1 } : { floor: 1, elev: 1 });
    }
  }
  sim.setCell(x0 + 3, y0 + w - 1, { obj: DOOR, floor: 1, elev: 1 });
  sim.setCell(x0 + 3, y0 + 3, { obj: BED1 });
  sim.setCell(x0 + 5, y0 + 3, { obj: BED2 });
}

interface TalkOut { ok: boolean; kind: string | null; reason: string | null }
function talkAt(r: Rig, npcId: string, x: number, y: number): TalkOut {
  r.sim.setPlayerPos('p1', x, y);
  const out = r.rt.dispatchAction('p1', RoomAction.NPC_TALK, { npcId }) as unknown as { ok: boolean; kind?: string; reason?: string };
  return { ok: out.ok, kind: out.kind ?? null, reason: out.reason ?? null };
}

const wireOf = (r: Rig, id: string): { x: number; y: number } | null => {
  const p = (r.sim.npcWirePositions() ?? []).find((q) => q.id === id);
  return p === undefined ? null : { x: p.x, y: p.y };
};

/* ---------- 场景(异步部分全在顶层跑完,`test()` 回调全部同步) ---------- */

type Outcome<T> = { ok: true; value: T } | { ok: false; error: string };
async function capture<T>(fn: () => Promise<T>): Promise<Outcome<T>> {
  try { return { ok: true, value: await fn() }; } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const oB = await capture(async () => {
  const r = boot(join(TMP_ROOT, 'world_1.db'));
  buildHouse(r.sim);
  r.live.livingStore().adjustNpcItem('npc_farmer', BERRY, 30);
  r.live.livingStore().adjustNpcItem('npc_fisher', BERRY, 30);
  /* 1 个拍起算 + 40 个周期:第 40 个周期恰好出生一个孩子(同 WS-FND-508-3)。 */
  beat(r, 41);
  const kid = bredRows(r)[0] ?? null;
  const kidId = kid === null ? null : kid.npcId;
  const active = activeNpcs().map((n: NpcDef) => n.id);
  const spots = storySpots();
  const born = {
    kidId,
    active,
    spotKeyCount: Object.keys(spots).length,
    kidSpot: kidId === null ? null : spots[kidId] ?? null,
    origSpotsKept: Object.keys(STORY_NPC_SPOTS).every((k) => {
      const p = spots[k];
      const q = STORY_NPC_SPOTS[k]!;
      return p !== undefined && p.x === q.x && p.y === q.y;
    }),
  };
  const bed = kidId === null ? null : (activeNpcs().find((n: NpcDef) => n.id === kidId)?.home ?? null);

  /* 等孩子走出床格 AWAY 格外。 */
  let away: { x: number; y: number } | null = null;
  let walked = 0;
  if (kidId !== null && bed !== null) {
    for (; walked < MAX_WALK_BEATS; walked += 1) {
      r.sim.setPlayerPos('p1', bed.x + 0.5 + PLAYER_STANDOFF, bed.y + 0.5);
      walkOnly(r, 1);
      const w = wireOf(r, kidId);
      if (w !== null && Math.hypot(w.x - bed.x, w.y - bed.y) > AWAY) { away = w; break; }
    }
  }
  /* 幽灵:玩家站到空床格旁(格心偏 +0.5 / +1.0,同 WS-FND-508 的 `talkTo`)。 */
  const ghost = kidId === null || bed === null || away === null ? null : talkAt(r, kidId, bed.x + 0.5, bed.y + 1.0);
  /* 实时:玩家站到孩子此刻所在格旁(线上口径是格角,格心 +0.5)。 */
  const live = kidId === null || away === null ? null : talkAt(r, kidId, away.x + 0.5, away.y + 0.5);

  await shutdownServer(r.rt, noStop, undefined, r.a.npcFlush);
  return { born, bed, away, walked, ghost, live };
});
rmSync(TMP_ROOT, { recursive: true, force: true });

function B(): Extract<typeof oB, { ok: true }>['value'] {
  if (!oB.ok) throw new Error(`场景失败:${oB.error}`);
  return oB.value;
}

/* ---------- 断言 ---------- */

test('FND600-1 出生后站位表不含孩子:仍是 16 键、原 16 个站位一个没动', () => {
  const b = B().born;
  ok(b.kidId !== null, '前置:库里有出生的孩子');
  eq(b.kidSpot, null, '站位表里没有孩子(孩子的位置由孩子内核给,站位表只留 STORY_NPC_SPOTS)');
  eq(b.spotKeyCount, 16, '站位表 16 键');
  eq(b.origSpotsKept, true, '原 16 个站位一个没动');
});

test('FND600-2 名册仍认孩子:activeNpcs 36、旧 35 在前、孩子排最后(搭话认人与帧序都读它)', () => {
  const b = B().born;
  ok(b.kidId !== null, '前置:库里有出生的孩子');
  eq(b.active.length, 36, '名册 36');
  eq(b.active.slice(0, 35), OLD35_IDS, '旧 35 位在前、顺序不变');
  eq(b.active[35], b.kidId, '孩子排在最后');
});

test('FND600-3 孩子走开后,玩家站到空床格旁搭话被拒(没有看不见的可搭话对象)', () => {
  const o = B();
  ok(o.bed !== null, '前置:名册里孩子的 home 是床格');
  ok(o.away !== null, `前置:孩子在 ${MAX_WALK_BEATS} 个内核拍内走出了床格 ${AWAY} 格外(实走 ${o.walked} 拍)`);
  ok(o.ghost !== null, '前置:做过幽灵搭话');
  eq(o.ghost?.ok, false, `站在空床格旁、孩子在别处:被拒(实得 ${JSON.stringify(o.ghost)})`);
});

test('FND600-4 孩子走开后,玩家站到孩子此刻所在处旁搭话成功(按内核里的实时位置判距)', () => {
  const o = B();
  ok(o.away !== null, '前置:孩子走出了床格');
  ok(o.live !== null, '前置:做过实时位置搭话');
  eq(o.live?.ok, true, `站在孩子实时位置旁:搭话成功(实得 ${JSON.stringify(o.live)})`);
});

test('FND600-5 源码文本:applyRoster 的 setStoryWiring 只灌 STORY_NPC_SPOTS,名册那一行仍含孩子', () => {
  const idx = strip(src('server/src/index.ts'));
  const seg = between(idx, 'const applyRoster', 'const breedOptions');
  ok(seg.length > 0, '锚点 applyRoster … breedOptions 在 index.ts 里');
  ok(
    seg.includes('setActiveNpcs([...OVERWORLD_NPCS, ...STORY_NPCS, ...children.map(breedChildDef)]);'),
    '名册一行:旧 35 + 全量孩子',
  );
  ok(seg.includes('setStoryWiring({'), 'applyRoster 里仍有 setStoryWiring(与名册相邻重算,同 WS-FND-380 的纪律)');
  ok(seg.includes('spots: STORY_NPC_SPOTS'), '站位表只灌 STORY_NPC_SPOTS');
  ok(!seg.includes('fromEntries'), '站位表不再拼孩子床格');
  ok(!/\.home\b/.test(seg), 'applyRoster 里不读孩子的 home(床格只是出生点,不进站位表)');
});

report('WS-FND-600-kid-spot-ghost');

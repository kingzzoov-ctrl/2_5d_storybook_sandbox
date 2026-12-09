/**
 * WS-FND-508 · a7impl 步 2:繁衍调度者接进真装配(`assemble({ overworld: true, dbPath })`)。
 *
 * ## 口径
 * ```text
 *   · 原版主世界没有含床的闭合房间 ⇒ 调度者在跑,但零出生,名册仍是 35 位、站位表仍是 16 键。
 *   · 玩家在农夫 / 渔夫家点旁盖一间屋、摆 517 + 518 ⇒ 两人「同住」,亲密度每周期 +2,
 *     攒到闸 3(80)才出生:差一个周期不出生,第 40 个周期恰好一次出生。
 *   · 孩子由第二个内核实例带着走(WALK 车道,依据用户第三批裁决「要让孩子走动」;旧口径是「站床格不走动、不进快脑」):
 *     `npcWirePositions()` / `positions()` 里有他(排在 19 位原居民之后),终存给他写 state.brain;
 *     名册(activeNpcs)认他、站位表(storySpots)不收他(WS-FND-600:站位表只留 STORY_NPC_SPOTS,孩子走开后床格旁不留幽灵)
 *     ⇒ NPC 帧里有他、玩家站到他的实时位置旁能搭上话(刚出生那一刻他就在床格上)。
 *   · 重启(同库重装配)不跑任何周期,名册就已含孩子(启动期从库重建)。
 *   · 内存居民库的主世界没有调度者(`breedStats() === null`),名册仍是 35 位。
 * ```
 * 帧口径:每个「拍」= 墙钟 +60 s(调度间隔)并喂 4 个快帧(32Hz → 8Hz,恰含一个整拍)。
 * 观测库:另建一个惰性居民库实例读同一条连接(`livingStore()` 是名册过滤视图,看不到孩子)。
 *
 * ## 守的是
 *   1  breedChildDef:三条互异台词、无 quest、id / 名字 / 站位 = 名册项
 *   2  原版主世界:零出生、名册 35、站位表 16、居民行 19
 *   3  闸 3 真生效:38 / 39 个周期不出生(亲密度 76 / 78),第 40 个周期恰好一次出生
 *   4  出生后名册认孩子、站位表不收孩子:activeNpcs 36(旧 35 在前)、站位表仍 16 键且不含孩子(WS-FND-600)、原 16 个站位不变、NPC 帧 36 条
 *   5  孩子在孩子内核里:在位置表(排在 19 位原居民之后)、终存有 state.brain、床位 / 双亲原样(旧口径:不在位置表、终存无 state.brain;WALK 车道依据用户第三批裁决改向)
 *   6  对话认人:站到床格旁搭话 ok,站远被拒
 *   7  重启重建:不跑周期名册即含孩子,站位表仍不含孩子(WS-FND-600),NPC 帧里有他
 *   8  内存居民库的主世界:无调度者、名册仍 35
 *   9  源码文本:只有 lazyStore 那一条 createNpcLive 调用带第 6 参,另两条仍是 4 参
 *
 * 运行:`tsx tests/WS-FND-508-breed-assemble.test.ts`(只用 `/tmp/a7impl_508_*` 下的临时库)
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { decodeNpcFrame } from '../shared/net/delta.ts';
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
import type { BreedDriverStats } from '../server/src/npc/breed_driver.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import { readBreedState } from '../server/src/npc/npc_breed.ts';

/* 动态引入并兜底「模块不存在」:改前代码没有这个文件,要红在具名断言上,而不是整进程崩(照 WS-FND-311)。 */
const drvMod = await import('../server/src/npc/breed_driver.ts').then((m) => m, () => null);
function need<T>(m: T | null, what: string): T {
  if (m === null) throw new Error(`${what} 不存在(改前代码没有这个文件)`);
  return m;
}

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

const T0 = 1_700_000_000_000;
const IV_MS = 60_000;
const BERRY = 121;
const WALL = 351;
const DOOR = 363;
const BED1 = 517;
const BED2 = 518;
const TMP_ROOT = mkdtempSync('/tmp/a7impl_508_');
let dbSeq = 0;
const freshPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };
const noStop = async (): Promise<void> => { /* 没有传输层 */ };

/** 顶层场景可能在基线上抛错(缺口子):包起来,让失败落在各条 `test()` 的具名断言上,而不是整进程崩(照 WS-FND-311)。 */
type Outcome<T> = { ok: true; value: T } | { ok: false; error: string };
async function capture<T>(fn: () => Promise<T>): Promise<Outcome<T>> {
  try { return { ok: true, value: await fn() }; } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
function got<T>(o: Outcome<T>, what: string): T {
  if (!o.ok) throw new Error(`${what} 场景失败:${o.error}`);
  return o.value;
}

const OLD35_IDS = [...OVERWORLD_NPCS, ...STORY_NPCS].map((n) => n.id);

type Assembled = ReturnType<typeof assemble>;
interface Rig {
  a: Assembled;
  rt: Assembled['runtime'];
  sim: WorldSim;
  live: NpcLive;
  roomId: string;
  /** 未过滤的居民库(另一个惰性实例,同一条连接):能看到孩子。 */
  obs: LivingWorldStore;
  clk: { t: number };
}

function boot(path: string | null, clk: { t: number } = { t: T0 }): Rig {
  const a = path === null
    ? assemble({ overworld: true, memory: true, db: null, archiveSink: null, mobs: false })
    : assemble({ overworld: true, mobs: false, dbPath: path, clock: { nowMs: () => clk.t } });
  const rt = a.runtime;
  rt.join({ userId: 'p1' });
  const sim = a.host as unknown as WorldSim;
  /* TS 的 private 只在编译期:观测口不改 world_sim.ts。 */
  const live = (sim as unknown as { npcLive: NpcLive }).npcLive;
  const db = rt.db;
  const obs = db instanceof SqliteDb ? createLazyLivingWorldStore(db, () => clk.t) : live.livingStore();
  return { a, rt, sim, live, roomId: rt.state.roomId, obs, clk };
}

/** 推进 n 个拍:每拍墙钟 +60 s,再喂 4 个连续快帧。 */
function beat(r: Rig, n: number): void {
  for (let i = 0; i < n; i += 1) {
    r.clk.t += IV_MS;
    for (let k = 0; k < 4; k += 1) r.sim.tick();
  }
}

const statsOf = (r: Rig): BreedDriverStats | null | undefined =>
  (r.live as Partial<Pick<NpcLive, 'breedStats'>>).breedStats?.();
const cyclesOf = (r: Rig): number => statsOf(r)?.cycles ?? -1;
const bredRows = (r: Rig): NpcRow[] =>
  r.obs.listNpcs(r.roomId).filter((x) => readBreedState(x.state).bornAtMs !== undefined);
const affOf = (r: Rig): [number | null, number | null] => [
  r.obs.getRelation('npc_farmer', 'npc_fisher')?.affinity ?? null,
  r.obs.getRelation('npc_fisher', 'npc_farmer')?.affinity ?? null,
];

/** 农夫(148,268)/ 渔夫(153,268)家点旁盖 9×9 闭合屋:左上角 (148,258),内部左上内角 (149,259),517 在 (151,261)、518 在 (153,261)。 */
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

const spotKeys = (): string[] => Object.keys(storySpots()).sort();
const frameOf = (r: Rig): { id: string; x: number; y: number; hasQuest: boolean }[] =>
  decodeNpcFrame(r.rt.npcFrame()).npcs.map((n) => ({ id: n.id, x: n.x, y: n.y, hasQuest: n.quest !== undefined }));

function talkTo(r: Rig, npcId: string, dx: number): { ok: boolean; kind: string | null } | null {
  const def = activeNpcs().find((n: NpcDef) => n.id === npcId);
  if (def === undefined) return null;
  r.sim.setPlayerPos('p1', def.home.x + 0.5 + dx, def.home.y + 1.0);
  const out = r.rt.dispatchAction('p1', RoomAction.NPC_TALK, { npcId }) as unknown as { ok: boolean; kind?: string };
  return { ok: out.ok, kind: out.kind ?? null };
}

/* ---------- 场景(异步部分全在顶层跑完,`test()` 回调全部同步) ---------- */

/** A:原版主世界(不盖房)。 */
const oA = await capture(async () => {
  const r = boot(freshPath());
  beat(r, 45);
  const out = {
    cycles: cyclesOf(r),
    births: bredRows(r).length,
    active: activeNpcs().length,
    spots: Object.keys(storySpots()).length,
    rows: r.obs.listNpcs(r.roomId).length,
  };
  await shutdownServer(r.rt, noStop, undefined, r.a.npcFlush);
  return out;
});

/** B:盖屋 + 喂食 ⇒ 攒亲密度到闸 3 出生;出生后读名册 / 帧 / 终存 / 搭话;再同库重装配读启动期名册。 */
const oB = await capture(async () => {
  const path = freshPath();
  const r = boot(path);
  buildHouse(r.sim);
  /* 食物给足:本组只看亲密度闸与名册,不让食物闸掺进来。 */
  r.live.livingStore().adjustNpcItem('npc_farmer', BERRY, 30);
  r.live.livingStore().adjustNpcItem('npc_fisher', BERRY, 30);
  beat(r, 1);
  beat(r, 38);
  const at38 = { cycles: cyclesOf(r), births: bredRows(r).length, aff: affOf(r) };
  beat(r, 1);
  const at39 = { cycles: cyclesOf(r), births: bredRows(r).length, aff: affOf(r) };
  beat(r, 1);
  const at40 = { cycles: cyclesOf(r), births: bredRows(r).length, aff: affOf(r) };

  const kid = bredRows(r)[0] ?? null;
  const kidId = kid?.npcId ?? null;
  const active = activeNpcs().map((n: NpcDef) => n.id);
  const kidDef = kidId === null ? null : activeNpcs().find((n: NpcDef) => n.id === kidId) ?? null;
  const spots = storySpots();
  const frame = frameOf(r);
  const wireIds = (r.sim.npcWirePositions() ?? []).map((p) => p.id);
  const posIds = r.live.positions().map((p) => p.id);
  r.live.flush();
  const kidRow = kidId === null ? null : r.obs.getNpc(kidId);
  const near = kidId === null ? null : talkTo(r, kidId, 0);
  const far = kidId === null ? null : talkTo(r, kidId, 10);
  const origSpotsKept = Object.keys(STORY_NPC_SPOTS).every((k) => {
    const p = spots[k];
    const q = STORY_NPC_SPOTS[k]!;
    return p !== undefined && p.x === q.x && p.y === q.y;
  });
  const post = { kidId, kidDef, kidRow, active, kidSpot: kidId === null ? null : spots[kidId] ?? null, origSpotsKept, frame, wireIds, posIds, near, far };

  await shutdownServer(r.rt, noStop, undefined, r.a.npcFlush);
  const r2 = boot(path);
  const restart = {
    active: activeNpcs().map((n: NpcDef) => n.id),
    kidSpot: kidId === null ? null : storySpots()[kidId] ?? null,
    frame: frameOf(r2),
    cycles: cyclesOf(r2),
  };
  await shutdownServer(r2.rt, noStop, undefined, r2.a.npcFlush);
  return { at38, at39, at40, post, restart };
});

/** C:内存居民库的主世界。 */
const oC = await capture(async () => {
  const r = boot(null);
  beat(r, 5);
  const out = { stats: statsOf(r) ?? null, active: activeNpcs().length };
  await shutdownServer(r.rt, noStop);
  return out;
});

rmSync(TMP_ROOT, { recursive: true, force: true });

const A = () => got(oA, 'A 原版主世界');
const B = () => got(oB, 'B 盖屋出生');
const C = () => got(oC, 'C 内存居民库');

/* ---------- 断言 ---------- */

test('FND508-1 breedChildDef:三条互异台词、无 quest、id / 名字 / 站位 = 名册项', () => {
  const { breedChildDef } = need(drvMod, 'breed_driver.ts');
  const def = breedChildDef({ npcId: 'npc_kid_x', name: '小豆', home: { x: 151, y: 261 } });
  eq(def.id, 'npc_kid_x', 'id');
  eq(def.name, '小豆', '名字');
  eq(def.home, { x: 151, y: 261 }, '站位 = 床格');
  ok(def.lines.length >= 3, `台词至少 3 条(实测 ${def.lines.length}):对话选句按差事状态在里面挑`);
  eq(new Set(def.lines).size, def.lines.length, '台词互不相同');
  eq(def.quest, undefined, '孩子不带 quest');
});

test('FND508-2 原版主世界:调度者在跑,零出生;名册仍 35、站位表仍 16、居民行 19', () => {
  ok(A().cycles >= 40, `调度者真的跑了(实测 ${A().cycles} 个周期),免得判据空转`);
  eq(A().births, 0, '没有含床房间 ⇒ 零出生');
  eq(A().active, 35, '名册 35');
  eq(A().spots, 16, '站位表 16 键');
  eq(A().rows, 19, '居民库里就是 19 位原居民');
});

test('FND508-3 闸 3 真生效:38 / 39 个周期不出生,第 40 个周期恰好一次出生', () => {
  const { AFFINITY_PER_CYCLE } = need(drvMod, 'breed_driver.ts');
  eq(B().at38.cycles, 38, '周期数 38');
  eq(B().at38.births, 0, '38 个周期:不出生');
  eq(B().at38.aff, [38 * AFFINITY_PER_CYCLE, 38 * AFFINITY_PER_CYCLE], '亲密度是攒出来的(双向)');
  eq(B().at39.births, 0, '39 个周期:不出生');
  eq(B().at39.aff, [39 * AFFINITY_PER_CYCLE, 39 * AFFINITY_PER_CYCLE], '39 个周期的亲密度仍低于闸 3');
  eq(B().at40.cycles, 40, '周期数 40');
  eq(B().at40.births, 1, '第 40 个周期恰好一次出生');
});

test('FND508-4 出生后名册认孩子、站位表不收孩子:activeNpcs 36、站位表无孩子、原 16 个站位不变、NPC 帧 36 条', () => {
  const p = B().post;
  ok(p.kidId !== null, '前置:库里有出生的孩子');
  eq(p.active.length, 36, '名册 36');
  eq(p.active.slice(0, 35), OLD35_IDS, '旧 35 位在前、顺序不变');
  eq(p.active[35], p.kidId, '孩子排在最后');
  eq(p.kidSpot, null, '站位表里没有孩子(WS-FND-600:站位表只留 STORY_NPC_SPOTS,孩子位置由孩子内核给)');
  eq(p.kidDef?.home, { x: 151, y: 261 }, '名册里的 home 也是床格');
  eq(p.origSpotsKept, true, '原 16 个站位一个没动');
  eq(p.frame.length, 36, 'NPC 帧 36 条');
  eq(p.frame.slice(0, 35).map((n) => n.id), OLD35_IDS, '帧序:旧 35 在前');
  const last = p.frame[35];
  eq([last?.id, last?.x, last?.y, last?.hasQuest], [p.kidId, 151, 261, false], '帧里的孩子:站在床格、不带 quest');
});

test('FND508-5 孩子在孩子内核里:在位置表(排在 19 位原居民之后)、终存有 state.brain、床位与双亲原样', () => {
  const p = B().post;
  ok(p.kidId !== null, '前置:库里有出生的孩子');
  eq(p.wireIds.includes(p.kidId!), true, 'npcWirePositions() 里有孩子');
  eq(p.posIds.length, 20, '快脑位置表是 19 位原居民加这一个孩子');
  eq(p.posIds.includes(p.kidId!), true, 'positions() 里有孩子');
  eq(p.posIds[19], p.kidId, '孩子排在 19 位原居民之后');
  ok(p.kidRow !== null, '孩子行在库里');
  ok((p.kidRow?.state as Record<string, unknown>).brain !== undefined, '终存给孩子写了快脑状态');
  eq(p.kidRow?.stage, 'CHILD', '刚出生是 CHILD');
  eq(readBreedState(p.kidRow!.state).bed, { homeRoomId: 'room@149,259', bedKey: 'bed@151,261#0' }, '床位 = 这间屋的第一张床');
  eq([...(p.kidRow?.parents ?? [])].sort(), ['npc_farmer', 'npc_fisher'], '双亲是农夫与渔夫');
});

test('FND508-6 对话认人:站到床格旁搭话 ok,站远被拒', () => {
  const p = B().post;
  ok(p.kidId !== null, '前置:库里有出生的孩子');
  eq(p.near?.ok, true, '站在孩子旁边:搭话成功(名册认人 + 内核实时位置判距;刚出生那一刻他在床格上)');
  eq(p.far?.ok, false, '站到 10 格外:被拒');
});

test('FND508-7 重启重建:不跑周期名册即含孩子,站位表仍不含孩子,NPC 帧里有他', () => {
  const p = B().post;
  const s = B().restart;
  ok(p.kidId !== null, '前置:库里有出生的孩子');
  eq(s.cycles, 0, '前置:重启后一个周期都没跑');
  eq(s.active.length, 36, '名册 36');
  eq(s.active[35], p.kidId, '孩子排在最后');
  eq(s.kidSpot, null, '站位表里没有孩子(WS-FND-600:重启后启动期重建同样只灌 STORY_NPC_SPOTS)');
  eq(s.frame.length, 36, 'NPC 帧 36 条');
  eq(s.frame[35]?.id, p.kidId, '帧里最后一条是孩子');
});

test('FND508-8 内存居民库的主世界:无调度者、名册仍 35', () => {
  eq(C().stats, null, 'breedStats() === null');
  eq(C().active, 35, '名册 35');
});

test('FND508-9 源码文本:只有 lazyStore 那一条 createNpcLive 调用带第 6 参', () => {
  const idx = strip(src('server/src/index.ts'));
  eq(count(idx, 'createNpcLive('), 3, 'createNpcLive 三处调用');
  eq(count(idx, 'OVERWORLD_NPCS, roomId, npcSeed)'), 2, '降级与非 SqliteDb 两条路径仍是 4 参(不建调度者)');
  ok(
    /createNpcLive\(sim\.npcLiveWorld\(\), OVERWORLD_NPCS, roomId, npcSeed, lazyStore, \w+\)/.test(idx),
    'lazyStore 那一条带第 6 参',
  );
});

report('WS-FND-508-breed-assemble');

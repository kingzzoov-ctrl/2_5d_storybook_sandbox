/**
 * WS-FND-588 · walk 车道:孩子走动不改原居民、不改内存库路径、不改 stateHash(无采集口夹具)。
 *
 * ## 口径
 * ```text
 *   孩子由第二个内核实例带着走,原居民的那个内核「一字不动」。没有采集 / 狩猎口时孩子与大人之间没有任何共享状态,所以:
 *     · 没有持久库 / 没有 breed(内存库路径):位置序列与 stateHash 与改前逐位相同(常量是改前代码实测的)
 *     · 有持久库 + breed 但库里一直没有孩子:同上,且与内存库路径逐拍相同(孩子内核一拍都不跑、不碰任何东西)
 *     · 库里有孩子(开局就有 / 运行中才出现):19 位原居民的逐拍位置序列、stateHash 与「没有孩子」的对照逐位相同;
 *       stateHash 只覆盖原居民内核,不并入孩子的哈希(WALK 的决定:并进来就无法与「没有孩子」逐位相同)
 *     · STORY 的 16 位静态居民不在快脑位置表里(它们没有库行、不归快脑管):位置表只有 19 位原居民与孩子
 *   有采集口且孩子与大人争同一格时原居民轨迹不可能逐位不变(共用预订表),那一支不在本文件范围,见 findings。
 * ```
 *
 * ## 守的是
 *   1  内存库路径:4 参 createNpcLive,3 个检查点的 stateHash 与逐拍位置链和改前实测常量相同,breedStats() === null
 *   2  持久库 + breed 但没有孩子:与内存库路径同一份常量(逐拍位置链、stateHash),孩子内核不改任何东西
 *   3  真名册 19 位原居民 + 孩子(开局就有 / 运行中出现):原居民逐拍位置链与 stateHash 与「没有孩子」逐位相同;
 *      孩子确实在走(非空判据);位置表恰是 19 位原居民 + 孩子,没有 STORY
 *   4  随机流隔离:六位近处居民(每次选巡逻点都取随机数)+ 一个孩子:原居民位置链与 stateHash 与「没有孩子」逐位相同
 *      (3 里的真名册居民离玩家远、多在摘要模拟里,几乎不取随机数,测不出孩子内核误用原居民随机流;变异 W25 钉它)
 *
 * 运行:`node tests/WS-FND-588-kid-walk-invariance.test.ts`(Node 24 直接跑 .ts)
 */

import { createHash } from 'node:crypto';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createNpcLive } from '../server/src/npc/npc_live.ts';
import type { NpcLive, NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { STORY_NPCS } from '../server/src/npc/story_npcs.ts';
import { BREED_DRIVER_INTERVAL_MS } from '../server/src/npc/breed_driver.ts';
import { GAME_DAY_MS, withBreedState } from '../server/src/npc/npc_breed.ts';
import type { LivingWorldStore } from '../server/src/npc/livingworld_types.ts';

const ROOM = 'r_walk_588';
const SEED = 588;
const T0 = 100 * GAME_DAY_MS;
const IV = BREED_DRIVER_INTERVAL_MS;

/** 六位居民,家点同 WS-FND-586 / 507。 */
const DEFS: readonly NpcDef[] = [
  ['npc_w_c', 107, 113], ['npc_w_a', 105, 105], ['npc_w_e', 109, 109],
  ['npc_w_b', 111, 107], ['npc_w_d', 115, 111], ['npc_w_p', 28, 24],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'],
}));

/** 极简世界:只有越界即阻挡;一位玩家站在 (108,108);没有采集 / 狩猎口。 */
function mkWorld(size: number): NpcLiveWorld {
  return {
    mapSize: () => size,
    townCenter: () => ({ x: 20, y: 20 }),
    townRadius: () => 20,
    players: () => [{ id: 'p1', x: 108, y: 108 }],
    blocked: (x, y) => {
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      return cx < 0 || cy < 0 || cx >= size || cy >= size;
    },
  };
}

const sha = (s: string): string => createHash('sha1').update(s).digest('hex').slice(0, 16);

/** 前 n 位(= 原居民,位置表里排在最前)的位置序列化。 */
const headOf = (live: NpcLive, n: number): string => JSON.stringify(live.positions().slice(0, n));

interface Checkpoint { frames: number; hash: string; pos: string }

/**
 * 从第 1 帧连续喂到各检查点:每个内核拍(4 帧)把前 n 位的位置滚进一条哈希链,检查点处取链与 stateHash。
 * `each` 在每帧之后调用(推进墙钟、种孩子之类的注入)。
 */
function runChecks(
  live: NpcLive, n: number, frames: readonly number[], each?: (frame: number) => void,
): Checkpoint[] {
  const h = createHash('sha1');
  const out: Checkpoint[] = [];
  const last = frames[frames.length - 1]!;
  for (let f = 1; f <= last; f += 1) {
    live.tick(f);
    if (each !== undefined) each(f);
    if (f % 4 === 0) h.update(headOf(live, n));
    if (frames.includes(f)) out.push({ frames: f, hash: live.stateHash(), pos: h.copy().digest('hex').slice(0, 16) });
  }
  return out;
}

/** 改前代码(基线 1ff5069)实测:六位居民、种子 588、没有采集口,从第 1 帧连续喂到各检查点。 */
const PIN: readonly Checkpoint[] = [
  { frames: 448, hash: '5e64b571', pos: 'ffe714366461a662' },
  { frames: 1952, hash: '89715931', pos: '806e9eb208518e9d' },
  { frames: 3200, hash: '74f395f4', pos: '6651c031b880fbf3' },
];
const FRAMES = PIN.map((c) => c.frames);

/* ---------- 1 内存库路径 ---------- */

test('FND588-1 内存库路径(4 参 createNpcLive):检查点的 stateHash 与逐拍位置链和改前实测常量逐位相同,breedStats() === null', () => {
  const live = createNpcLive(mkWorld(200), DEFS, ROOM, SEED);
  const got = runChecks(live, DEFS.length, FRAMES);
  eq(live.breedStats(), null, '没有持久库 / breed:没有调度者');
  eq(live.positions().map((p) => p.id), DEFS.map((d) => d.id), '位置表恰是六位居民');
  for (let i = 0; i < PIN.length; i += 1) {
    eq(got[i]!.hash, PIN[i]!.hash, `${PIN[i]!.frames} 帧:stateHash 与改前相同`);
    eq(got[i]!.pos, PIN[i]!.pos, `${PIN[i]!.frames} 帧:逐拍位置链与改前相同`);
  }
});

/* ---------- 2 持久库 + breed 但没有孩子 ---------- */

test('FND588-2 持久库 + breed、库里一直没有孩子:与内存库路径同一份常量(孩子内核一拍都不跑、不碰任何东西)', () => {
  const store = createMemoryLivingWorldStore();
  const clock = { t: T0 };
  const rosters: number[] = [];
  const live = createNpcLive(mkWorld(200), DEFS, ROOM, SEED, store, {
    houses: () => [], objAt: () => 0, nowMs: () => clock.t, onRoster: (c) => { rosters.push(c.length); },
  });
  const got = runChecks(live, DEFS.length, FRAMES, (f) => { if (f % 40 === 0) clock.t += IV; });
  const s = live.breedStats();
  ok(s !== null && s.cycles >= 70, `调度者真的跑了(周期 ${s?.cycles} ≥ 70)`);
  eq(s?.births, 0, '没有出生');
  eq(rosters, [], '孩子名册从未变过 ⇒ 回调一次都没有');
  eq(live.positions().map((p) => p.id), DEFS.map((d) => d.id), '位置表恰是六位居民');
  for (let i = 0; i < PIN.length; i += 1) {
    eq(got[i]!.hash, PIN[i]!.hash, `${PIN[i]!.frames} 帧:stateHash 与内存库路径相同`);
    eq(got[i]!.pos, PIN[i]!.pos, `${PIN[i]!.frames} 帧:逐拍位置链与内存库路径相同`);
  }
});

/* ---------- 3 真名册 + 孩子 ---------- */

type KidMode = 'none' | 'start' | 'mid';
const KID_ID = 'npc_kid_588';
const MID_FRAME = 800;

function seedKid(store: LivingWorldStore): void {
  store.upsertNpc({
    npcId: KID_ID, roomId: ROOM, name: '孩子588', stage: 'CHILD', level: 1, xp: 0,
    classes: {}, traits: [], parents: [], homeRoomId: null,
    state: withBreedState({}, { bornAtMs: T0, bed: { homeRoomId: 'room@100,100', bedKey: 'bed@104,104#0' } }),
  });
}

/** 19 位真原居民 + 持久库 + breed;三种变体除了那个孩子之外一切相同(含 MID_FRAME 处同样拨一个调度间隔)。 */
function runReal(mode: KidMode) {
  const store = createMemoryLivingWorldStore();
  const clock = { t: T0 };
  const rosters: string[][] = [];
  if (mode === 'start') seedKid(store);
  const live = createNpcLive(mkWorld(512), OVERWORLD_NPCS, ROOM, SEED, store, {
    houses: () => [], objAt: () => 0, nowMs: () => clock.t, onRoster: (c) => { rosters.push(c.map((k) => k.npcId)); },
  });
  const n = OVERWORLD_NPCS.length;
  let kidMoves = 0;
  let prev: string | null = null;
  const idsAt: Record<number, string[]> = {};
  const got = runChecks(live, n, [MID_FRAME - 4, 1600], (f) => {
    if (f === MID_FRAME - 4 || f === 1600) idsAt[f] = live.positions().map((p) => p.id);
    if (f === MID_FRAME - 4) {
      if (mode === 'mid') seedKid(store);
      clock.t += IV;
    }
    if (f % 4 === 0) {
      const p = live.positions().find((q) => q.id === KID_ID);
      const cur = p === undefined ? null : `${p.x},${p.y}`;
      if (cur !== null && prev !== null && cur !== prev) kidMoves += 1;
      prev = cur;
    }
  });
  return { got, kidMoves, rosters, idsAt, finalIds: live.positions().map((p) => p.id) };
}

test('FND588-3 真名册 19 位 + 孩子(开局就有 / 运行中出现):原居民逐拍位置链与 stateHash 与「没有孩子」逐位相同;孩子确实在走;位置表没有 STORY', () => {
  const ctl = runReal('none');
  const origIds = OVERWORLD_NPCS.map((d) => d.id);
  eq(origIds.length, 19, '前置:原居民 19 位');
  eq(ctl.finalIds, origIds, '对照:位置表恰是 19 位原居民');
  eq(ctl.rosters, [], '对照:没有孩子 ⇒ 名册回调从未触发');
  const storyIds = new Set(STORY_NPCS.map((d) => d.id));
  for (const mode of ['start', 'mid'] as const) {
    const r = runReal(mode);
    eq(r.finalIds, [...origIds, KID_ID], `${mode}:位置表 = 19 位原居民 + 孩子(原居民在前)`);
    eq(r.finalIds.some((id) => storyIds.has(id)), false, `${mode}:位置表里没有 STORY 居民`);
    for (let i = 0; i < ctl.got.length; i += 1) {
      eq(r.got[i]!.pos, ctl.got[i]!.pos, `${mode} ${ctl.got[i]!.frames} 帧:19 位原居民逐拍位置链与「没有孩子」逐位相同`);
      eq(r.got[i]!.hash, ctl.got[i]!.hash, `${mode} ${ctl.got[i]!.frames} 帧:stateHash 与「没有孩子」逐位相同(不并入孩子的哈希)`);
    }
    ok(r.kidMoves >= 20, `${mode}:孩子确实在走(位置变了 ${r.kidMoves} 次 ≥ 20;否则「原居民不变」是空判据)`);
  }
  const mid = runReal('mid');
  eq(mid.idsAt[MID_FRAME - 4], origIds, 'mid:孩子出现之前的那一拍位置表只有原居民');
  eq(mid.rosters, [[KID_ID]], 'mid:名册回调恰好一次,带这一个孩子');
});

/* ---------- 4 随机流隔离 ---------- */

test('FND588-4 随机流隔离:六位近处居民 + 一个在走的孩子,原居民逐拍位置链与 stateHash 与改前实测常量(无孩子)逐位相同', () => {
  const store = createMemoryLivingWorldStore();
  seedKid(store);
  const clock = { t: T0 };
  const live = createNpcLive(mkWorld(200), DEFS, ROOM, SEED, store, {
    houses: () => [], objAt: () => 0, nowMs: () => clock.t, onRoster: () => { /* 判据只看位置 */ },
  });
  let kidMoves = 0;
  let prev: string | null = null;
  const got = runChecks(live, DEFS.length, FRAMES, (f) => {
    if (f % 4 !== 0) return;
    const p = live.positions().find((q) => q.id === KID_ID);
    const cur = p === undefined ? null : `${p.x},${p.y}`;
    if (cur !== null && prev !== null && cur !== prev) kidMoves += 1;
    prev = cur;
  });
  eq(live.positions().map((p) => p.id), [...DEFS.map((d) => d.id), KID_ID], '位置表 = 六位居民 + 孩子');
  ok(kidMoves >= 40, `孩子确实在走(位置变了 ${kidMoves} 次 ≥ 40;否则「原居民不变」是空判据)`);
  for (let i = 0; i < PIN.length; i += 1) {
    eq(got[i]!.hash, PIN[i]!.hash, `${PIN[i]!.frames} 帧:stateHash 与无孩子的改前常量相同`);
    eq(got[i]!.pos, PIN[i]!.pos, `${PIN[i]!.frames} 帧:原居民逐拍位置链与无孩子的改前常量相同(孩子没有动用原居民的随机流)`);
  }
});

report('WS-FND-588-kid-walk-invariance');

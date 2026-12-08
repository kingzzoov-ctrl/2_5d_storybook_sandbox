/**
 * WS-FND-586 · walk 车道:繁衍出的孩子进快脑、会走动(用户裁决「要让孩子走动」)。
 *
 * ## 口径
 * ```text
 *   持久库 + breed 齐备 ⇒ 孩子由 createNpcLive 里的第二个内核实例带着走
 *     · 出生发生在运行中:调度者那一拍的名册回调里孩子入册,当拍 positions() / wirePositions() 就多一位,站在床格(不被传送到镇心)
 *     · 之后每个内核拍都在走:位置随拍变化,且不出家点(= 床格)NPC_CHILD_HOME_RADIUS 以内
 *     · 落库:只多一份 state.brain;state.breed 的 bornAtMs / bed 原样,listBredChildren 的认人口径与站位不变
 *     · 搭话:engage(孩子) 为 true,原地站住 NPC_TALK_HOLD_MS(内核既有逻辑),期满接着走
 *     · 重启:同一个库再建 createNpcLive,孩子一入场就在上次终存的位置(不等第一个调度周期、不回床格)
 * ```
 * 帧口径同 WS-FND-507:每个「拍」喂 4 个连续快帧(32Hz → 8Hz,恰含一个整拍);调度者读的墙钟由测试自己拨。
 * 没有采集 / 狩猎口,所以孩子只会巡逻 / 找玩家社交,原居民与孩子之间没有任何共享状态。
 *
 * 运行:`tsx tests/WS-FND-586-kid-walk-live.test.ts`
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createNpcLive } from '../server/src/npc/npc_live.ts';
import type { NpcLive, NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import { BREED_DRIVER_INTERVAL_MS, listBredChildren } from '../server/src/npc/breed_driver.ts';
import type { BreedChild } from '../server/src/npc/breed_driver.ts';
import { NPC_CHILD_HOME_RADIUS, NPC_TALK_HOLD_MS, NPC_TICK_MS } from '../server/src/npc/npc_sim.ts';
import { BREED_FOOD_COST, GAME_DAY_MS, readBreedState } from '../server/src/npc/npc_breed.ts';
import type { LivingWorldStore } from '../server/src/npc/livingworld_types.ts';

const ROOM = 'r_walk_586';
const SEED = 586;
const T0 = 100 * GAME_DAY_MS;
const WSIZE = 200;
const BERRY = 121;
const BED1 = 517;
const BED2 = 518;

type Cell = { x: number; y: number };

/** 六位居民,家点同 WS-FND-507(五位在屋子 16 格以内,npc_w_p 在镇上)。 */
const DEFS: readonly NpcDef[] = [
  ['npc_w_c', 107, 113], ['npc_w_a', 105, 105], ['npc_w_e', 109, 109],
  ['npc_w_b', 111, 107], ['npc_w_d', 115, 111], ['npc_w_p', 28, 24],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'],
}));
const IN_HOUSE = ['npc_w_a', 'npc_w_b', 'npc_w_c', 'npc_w_d', 'npc_w_e'];

/** 极简世界:只有越界即阻挡;一位玩家站在居民堆里,内核走近场步进。 */
function mkWorld(): NpcLiveWorld {
  return {
    mapSize: () => WSIZE,
    townCenter: () => ({ x: 20, y: 20 }),
    townRadius: () => 20,
    players: () => [{ id: 'p1', x: 108, y: 108 }],
    blocked: (x, y) => {
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      return cx < 0 || cy < 0 || cx >= WSIZE || cy >= WSIZE;
    },
  };
}

function rect(x0: number, y0: number, x1: number, y1: number): Cell[] {
  const out: Cell[] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) out.push({ x, y });
  return out;
}
/** 内部 13×13、左上内角 (100,100) ⇒ 民居 `room@100,100`;床位 `bed@104,104#0`、`bed@108,104#0`、`bed@108,104#1`。 */
const HOUSE = rect(100, 100, 112, 112);
const BEDS = new Map<string, number>([['104,104', BED1], ['108,104', BED2]]);

interface Rig {
  live: NpcLive;
  store: LivingWorldStore;
  clock: { t: number };
  rosters: BreedChild[][];
  /** 推进 n 个拍;墙钟不动(调度者不到点)。 */
  walk(n: number): void;
  /** 墙钟拨一个调度间隔再喂一拍 ⇒ 调度者恰好推一个周期。 */
  cycle(): void;
  frame(): number;
}

function mk(store: LivingWorldStore, start = 0): Rig {
  const clock = { t: T0 };
  const rosters: BreedChild[][] = [];
  const live = createNpcLive(mkWorld(), DEFS, ROOM, SEED, store, {
    houses: () => [HOUSE],
    objAt: (x, y) => BEDS.get(`${x},${y}`) ?? 0,
    nowMs: () => clock.t,
    onRoster: (c) => { rosters.push(c); },
  });
  let frame = start;
  const walk = (n: number): void => {
    for (let i = 0; i < n; i += 1) for (let k = 0; k < 4; k += 1) { frame += 1; live.tick(frame); }
  };
  return {
    live, store, clock, rosters, walk, frame: () => frame,
    cycle(): void { clock.t += BREED_DRIVER_INTERVAL_MS; walk(1); },
  };
}

/** 让屋里五位居民两两亲密度够闸 3、各带够育儿食物:下一个周期就会出生。 */
function readyToBreed(store: LivingWorldStore): void {
  for (const a of IN_HOUSE) {
    store.adjustNpcItem(a, BERRY, BREED_FOOD_COST);
    for (const b of IN_HOUSE) {
      if (a !== b) store.upsertRelation({ npcId: a, targetId: b, targetType: 'NPC', affinity: 80, trust: 0, memorySummary: '' });
    }
  }
}

/** 造一个会在第一个周期出生孩子的现场:预热一拍让调度者起算,再走一个周期。返回孩子的 id。 */
function birthRig(): { r: Rig; kidId: string } {
  const store = createMemoryLivingWorldStore();
  const r = mk(store);
  r.walk(1);
  readyToBreed(store);
  eq(listBredChildren(store, ROOM).length, 0, '前置:出生之前库里没有孩子');
  r.cycle();
  const kids = listBredChildren(store, ROOM);
  eq(kids.length, 1, '前置:这一个周期恰好出生一个孩子');
  return { r, kidId: kids[0]!.npcId };
}

const posOf = (live: NpcLive, id: string): { x: number; y: number } | null => {
  const p = live.positions().find((q) => q.id === id);
  return p === undefined ? null : { x: p.x, y: p.y };
};

/* ---------- 1 出生当下 ---------- */

test('FND586-1 出生发生在运行中:同一个 live、同一拍,位置表与下行位置多一位孩子,站在床格(不被传送到镇心)', () => {
  const { r, kidId } = birthRig();
  const ids = r.live.positions().map((p) => p.id);
  eq(ids.length, 7, '位置表 6 + 1');
  eq(ids.slice(0, 6), DEFS.map((d) => d.id), '原居民在前、顺序不变');
  eq(ids[6], kidId, '孩子排在最后');
  eq(r.live.wirePositions().map((p) => p.id), ids, '下行位置表与内核口径同序同人');
  const kid = listBredChildren(r.store, ROOM)[0]!;
  eq(kid.home, { x: 104, y: 104 }, '前置:第一张床 = bed@104,104#0');
  const p0 = posOf(r.live, kidId)!;
  eq(p0, { x: 104.5, y: 104.5 }, '出生那一拍:站在床格中心(内核口径 = 床格 + 0.5),不是镇心附近的散点');
  const w = r.live.wirePositions()[6]!;
  eq([w.x, w.y], [104, 104], '线上口径 = 床格角');
  eq(r.rosters.length, 1, '名册回调恰好一次(出生)');
  eq(r.rosters[0]!.map((c) => c.npcId), [kidId], '回调带全量孩子名册');
});

test('FND586-2 出生后的每个内核拍都在走:位置随拍变化,且始终在家点(床格)12 格以内', () => {
  const { r, kidId } = birthRig();
  const seen = new Set<string>();
  let far = 0;
  let maxD = 0;
  let moves = 0;
  let prev = posOf(r.live, kidId)!;
  for (let i = 0; i < 400; i += 1) {
    r.walk(1);
    const p = posOf(r.live, kidId)!;
    seen.add(`${p.x},${p.y}`);
    if (p.x !== prev.x || p.y !== prev.y) moves += 1;
    prev = p;
    const d = Math.hypot(p.x - 104.5, p.y - 104.5);
    if (d > maxD) maxD = d;
    if (d > NPC_CHILD_HOME_RADIUS) far += 1;
  }
  ok(moves >= 40, `400 拍里位置变了至少 40 次(实测 ${moves})`);
  ok(seen.size >= 40, `走过至少 40 个不同的点(实测 ${seen.size})`);
  ok(maxD >= 2, `离开床格至少 2 格(实测最远 ${maxD.toFixed(2)})`);
  eq(far, 0, '从不越出家点 NPC_CHILD_HOME_RADIUS');
  eq(r.live.positions().length, 7, '位置表恒为 7 位');
  eq(r.rosters.length, 1, '走动期间名册回调不再触发(孩子集合没变 ⇒ 不重载孩子内核)');
});

/* ---------- 2 落库口径 ---------- */

test('FND586-3 落库:终存后孩子行多一份 state.brain;state.breed 的 bornAtMs / bed 原样,孩子名册(认人与站位)不变', () => {
  const { r, kidId } = birthRig();
  const before = r.store.getNpc(kidId)!;
  const breed0 = readBreedState(before.state);
  const seeded = before.state.brain as Record<string, unknown> | undefined;
  ok(seeded !== undefined && seeded.v === 1, '前置:孩子入册那一拍就落了脑状态(不等终存)');
  eq([seeded!.x, seeded!.y, seeded!.homeX, seeded!.homeY], [104.5, 104.5, 104.5, 104.5], '前置:入册时位置与家点都是床格中心,不是镇心散点');
  const listBefore = JSON.stringify(listBredChildren(r.store, ROOM));
  r.walk(300);
  r.live.flush();
  const after = r.store.getNpc(kidId)!;
  const brain = after.state.brain as Record<string, unknown> | undefined;
  ok(brain !== undefined && brain.v === 1, '终存后有 state.brain');
  eq([brain!.homeX, brain!.homeY], [104.5, 104.5], '家点 = 床格中心');
  const moved = Math.hypot((brain!.x as number) - 104.5, (brain!.y as number) - 104.5);
  ok(moved > 0, `脑状态里的位置已不是床格(离开 ${moved.toFixed(2)} 格)`);
  eq(readBreedState(after.state), breed0, 'state.breed 一字不动(bornAtMs / bed / genes / 双亲记录)');
  eq(JSON.stringify(listBredChildren(r.store, ROOM)), listBefore, '孩子名册(npcId / 名字 / 站位 = 床格)不因走动而变');
  eq(after.stage, 'CHILD', '阶段不变');
  eq(after.parents, before.parents, '双亲不变');
});

/* ---------- 3 搭话 ---------- */

test('FND586-4 搭话:engage(孩子) 为 true,原地站住 NPC_TALK_HOLD_MS,期满接着走;不认识的 id 仍是 false', () => {
  const { r, kidId } = birthRig();
  r.walk(40);
  eq(r.live.engage(kidId), true, '孩子在孩子内核里:搭话成功');
  eq(r.live.engage('npc_w_a'), true, '原居民照旧');
  eq(r.live.engage('npc_nobody'), false, '不认识的 id 仍是 false');
  const held = posOf(r.live, kidId)!;
  const holdTicks = Math.floor(NPC_TALK_HOLD_MS / NPC_TICK_MS);
  for (let i = 0; i < holdTicks - 4; i += 1) {
    r.walk(1);
    eq(posOf(r.live, kidId), held, `站住期内第 ${i + 1} 拍位置不动`);
  }
  let moved = false;
  for (let i = 0; i < 400 && !moved; i += 1) {
    r.walk(1);
    const p = posOf(r.live, kidId)!;
    moved = p.x !== held.x || p.y !== held.y;
  }
  ok(moved, '期满之后接着走');
});

/* ---------- 4 重启 ---------- */

test('FND586-5 重启:同一个库再建 createNpcLive,孩子一入场就在上次终存的位置(不等周期、不回床格)', () => {
  const { r, kidId } = birthRig();
  r.walk(300);
  r.live.flush();
  const saved = r.store.getNpc(kidId)!.state.brain as { x: number; y: number };
  ok(Math.hypot(saved.x - 104.5, saved.y - 104.5) > 0, '前置:终存时孩子已离开床格');
  const r2 = mk(r.store);
  eq(r2.live.positions().map((p) => p.id), [...DEFS.map((d) => d.id), kidId], '重启后构造完成就有孩子(没跑任何周期)');
  eq(posOf(r2.live, kidId), { x: saved.x, y: saved.y }, '位置 = 上次终存');
  eq(r2.live.breedStats()?.cycles, 0, '前置:一个周期都没跑');
  const p0 = posOf(r2.live, kidId)!;
  let moved = false;
  for (let i = 0; i < 400 && !moved; i += 1) {
    r2.walk(1);
    const p = posOf(r2.live, kidId)!;
    moved = p.x !== p0.x || p.y !== p0.y;
  }
  ok(moved, '重启后接着走');
});

report('WS-FND-586-kid-walk-live');

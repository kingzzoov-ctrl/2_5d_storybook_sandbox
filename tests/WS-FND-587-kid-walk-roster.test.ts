/**
 * WS-FND-587 · walk 车道:孩子进出快脑名册(出生之外的那一半):退隐 / 归档离册、无幽灵、超名额、幽灵行过滤、重载不瞬移。
 *
 * ## 口径
 * ```text
 *   名册 = 调度者回调给的「库里全部孩子」;孩子内核只放其中前 kidSlots(= LIVING_NPC_MAX_ACTIVE − 原居民数)个(npcId 升序)
 *     · 退隐(满 RETIRE_AGE_MS)⇒ 当拍离册:位置表 / 下行位置不再有他,行已归档、库存已转走,之后无论走多少拍、终存几次都不会把他写回库
 *     · 归档发生了、但名册回调还没到(同一周期里归档之后的步骤抛错)⇒ 孩子内核里那位已死的孩子照常被内核发现并丢掉:
 *       不拆世界格子、不往库里加库存、不复活行;下个周期恢复后再离册
 *     · 超名额:原居民永远优先、全在内核里;多出的孩子留在床格站桩(位置表里仍有、一动不动、engage 为 false、没有脑状态);
 *       名额让出来(前面的孩子退隐)⇒ 排队的孩子顶上、开始走
 *     · 库里非名册非孩子的行(手写的大人 / 手写的 CHILD / 缺床位的 CHILD / RETIRED)一律被过滤:不入内核、不走、不拆格子、行原样
 *     · 名册变化(出生 / 退隐)那一拍,别的在走的孩子位置连续(重载前先落库,不被拉回上次落库点)
 * ```
 * 夹具:同 WS-FND-586(六位居民、一间带两张床的 13×13 屋、玩家站在居民堆里);需要采集的条目给一片不挡路的草(118 / 123)。
 *
 * ## 守的是
 *   1  退隐离册:位置表 / 下行位置恢复为原居民、名册回调 [];行归档、库存空;之后走 200 拍 + 终存,库里不再有这个孩子,engage 为 false
 *   2  归档到名册回调之间(注入:同周期里归档之后抛错):窗口里每一拍孩子行都不在库里、库存恒空;恢复后下个周期离册
 *   3  超名额(22 位原居民 + 3 个孩子,名额 2):位置表 25 位、原居民全在走、前两个孩子在走、第三个钉在床格、只有前两个有脑状态
 *   4  原居民 24 位占满硬帽(名额 0):孩子留在床格、没有脑状态、engage 为 false,原居民一位不少
 *   5  名额让出:最前面的孩子退隐 ⇒ 排队的孩子顶上并开始走,退隐者离开位置表
 *   6  幽灵行过滤:四种非名册行(手写大人带库存与脑状态 / 手写 CHILD / 缺床位的 CHILD / RETIRED)原样不动,位置表里只有原居民与那一个合法孩子
 *   7  重载不瞬移:第二个孩子出生那一拍,第一个孩子的位置只多走一步,不被拉回上次落库点
 *   8  原居民超过硬帽(26 位 > 24):名额钳在 0 而不是 −2,3 个孩子全留在床格(去掉 Math.max(0, ..) 钳位后负数名额会让 slice 放进孩子,变异 W06 钉它)
 *   9  终存写的是孩子此刻的位置:落库节流线(15 秒)之前库里还是入册时的床格,flush 之后才是当前位置(变异 W30:flush 不终存孩子内核)
 *   10 名册变了但入册的那一批没变(名额之外的第三个孩子出生):孩子内核不重载,在走的孩子位置链与对照逐位相同(变异 W09、W18)
 *   11 名额被挤掉:名册前面来了新孩子,原先在走的最后一个孩子回床格站桩、搭话回 false(变异 W14:不清上一批名册集合)
 *   12 孩子内核载入抛错:本次回调失败,下个周期重试成功后才开始走(变异 W38:指纹先于载入更新 ⇒ 重试被当成没变)
 *
 * 运行:`node tests/WS-FND-587-kid-walk-roster.test.ts`(Node 24 直接跑 .ts)
 */

import { createHash } from 'node:crypto';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createNpcLive } from '../server/src/npc/npc_live.ts';
import type { NpcLive, NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import type { HarvestRead } from '../server/src/npc/harvest_scan.ts';
import { BREED_DRIVER_INTERVAL_MS, listBredChildren } from '../server/src/npc/breed_driver.ts';
import type { BreedChild } from '../server/src/npc/breed_driver.ts';
import { LIVING_NPC_MAX_ACTIVE } from '../server/src/npc/livingworld_limits.ts';
import { NPC_PERSIST_MIN_GAP_MS, NPC_TICK_MS } from '../server/src/npc/npc_sim.ts';
import { BREED_FOOD_COST, GAME_DAY_MS, RETIRE_AGE_MS, readBreedState, withBreedState } from '../server/src/npc/npc_breed.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';

const ROOM = 'r_walk_587';
const SEED = 587;
const T0 = 100 * GAME_DAY_MS;
const WSIZE = 200;
const BERRY = 121;
const BED1 = 517;
const BED2 = 518;
const IV = BREED_DRIVER_INTERVAL_MS;

type Cell = { x: number; y: number };

/** 六位居民,家点同 WS-FND-586 / 507(五位在屋子 16 格以内,npc_w_p 在镇上)。 */
const DEFS: readonly NpcDef[] = [
  ['npc_w_c', 107, 113], ['npc_w_a', 105, 105], ['npc_w_e', 109, 109],
  ['npc_w_b', 111, 107], ['npc_w_d', 115, 111], ['npc_w_p', 28, 24],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'],
}));
const IN_HOUSE = ['npc_w_a', 'npc_w_b', 'npc_w_c', 'npc_w_d', 'npc_w_e'];

/** n 位散开的原居民(家点在 y ≥ 120 的一片,离孩子们的床格 16 格以上;没有采集口时两边互不相干)。 */
function manyDefs(n: number): NpcDef[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `npc_o${String(i).padStart(2, '0')}`,
    name: `原居民${i}`,
    home: { x: 100 + (i % 5) * 4, y: 124 + Math.floor(i / 5) * 4 },
    lines: ['一', '二', '三'],
  }));
}

/** 极简世界:只有越界即阻挡;一位玩家站在居民堆里。`harvest` 时在屋内外铺一片不挡路的草(118 / 123,奇数坐标 ⇒ 避开床格)。 */
function mkWorld(harvest: boolean): NpcLiveWorld {
  const cells = new Map<string, number>();
  if (harvest) {
    for (let i = 0; i < 7; i += 1) for (let j = 0; j < 7; j += 1) cells.set(`${99 + 2 * i},${99 + 2 * j}`, (i + j) % 2 === 0 ? 118 : 123);
  }
  const resourceAt: HarvestRead['resourceAt'] = (x, y) => cells.get(`${x},${y}`) ?? 0;
  const harvestCell: HarvestRead['harvestCell'] = (x, y) => {
    const k = `${x},${y}`;
    const o = cells.get(k);
    if (o === undefined) return { ok: false };
    cells.delete(k);
    return { ok: true, objId: o };
  };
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
    ...(harvest ? { resourceAt, harvestCell } : {}),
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
  /** 注入口:`failHouses` 为 true 时调度者读房间会抛错(周期里归档之后的那一步,名册回调到不了);
   *  `noHouse` 为 true 时世界里没有含床的房间 ⇒ 不会同住、不会出生(退隐 / 重载的周期里不让新孩子混进名册)。 */
  flags: { failHouses: boolean; noHouse: boolean };
  /** 推进 n 个拍;墙钟不动(调度者不到点)。 */
  walk(n: number): void;
  /** 墙钟拨一个调度间隔再喂一拍 ⇒ 调度者恰好推一个周期。 */
  cycle(): void;
}

interface RigOpts { defs?: readonly NpcDef[]; harvest?: boolean; house?: boolean }

function mk(store: LivingWorldStore, o: RigOpts = {}): Rig {
  const clock = { t: T0 };
  const flags = { failHouses: false, noHouse: false };
  const rosters: BreedChild[][] = [];
  const house = o.house ?? true;
  const live = createNpcLive(mkWorld(o.harvest ?? false), o.defs ?? DEFS, ROOM, SEED, store, {
    houses: () => {
      if (flags.failHouses) throw new Error('房间扫描炸了(587 注入)');
      return house && !flags.noHouse ? [HOUSE] : [];
    },
    objAt: (x, y) => BEDS.get(`${x},${y}`) ?? 0,
    nowMs: () => clock.t,
    onRoster: (c) => { rosters.push(c); },
  });
  let frame = 0;
  const walk = (n: number): void => {
    for (let i = 0; i < n; i += 1) for (let k = 0; k < 4; k += 1) { frame += 1; live.tick(frame); }
  };
  return { live, store, clock, rosters, flags, walk, cycle(): void { clock.t += IV; walk(1); } };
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

/** 预热一拍让调度者起算,再走一个周期出生一个孩子。返回孩子 id 与出生时刻。 */
function birthRig(o: RigOpts = {}): { r: Rig; kidId: string; bornAt: number } {
  const store = createMemoryLivingWorldStore();
  const r = mk(store, o);
  r.walk(1);
  readyToBreed(store);
  eq(listBredChildren(store, ROOM).length, 0, '前置:出生之前库里没有孩子');
  r.cycle();
  const kids = listBredChildren(store, ROOM);
  eq(kids.length, 1, '前置:这一个周期恰好出生一个孩子');
  const kidId = kids[0]!.npcId;
  return { r, kidId, bornAt: readBreedState(store.getNpc(kidId)!.state).bornAtMs! };
}

/** 手写一个带出生记录与床位的孩子行(同 WS-FND-507 的 seedKid):调度者与名册回调当它是繁衍出的孩子。 */
function seedKid(store: LivingWorldStore, npcId: string, bornAtMs: number, bedKey: string): void {
  const row: NpcRow = {
    npcId, roomId: ROOM, name: `孩子${npcId}`, stage: 'CHILD', level: 1, xp: 0,
    classes: {}, traits: [], parents: [], homeRoomId: null,
    state: withBreedState({}, { bornAtMs, bed: { homeRoomId: 'room@100,100', bedKey } }),
  };
  store.upsertNpc(row);
}

const posOf = (live: NpcLive, id: string): { x: number; y: number } | null => {
  const p = live.positions().find((q) => q.id === id);
  return p === undefined ? null : { x: p.x, y: p.y };
};
const idsOf = (live: NpcLive): string[] => live.positions().map((p) => p.id);
const totalItems = (store: LivingWorldStore, id: string): number => store.npcItems(id).reduce((n, s) => n + s.count, 0);

/** 走 n 拍,返回每个 id 在这期间位置变过几次。 */
function moveCounts(r: Rig, ids: readonly string[], n: number): Map<string, number> {
  const out = new Map<string, number>(ids.map((id) => [id, 0]));
  let prev = new Map(ids.map((id) => [id, posOf(r.live, id)]));
  for (let i = 0; i < n; i += 1) {
    r.walk(1);
    for (const id of ids) {
      const p = posOf(r.live, id);
      const q = prev.get(id) ?? null;
      if (p !== null && q !== null && (p.x !== q.x || p.y !== q.y)) out.set(id, (out.get(id) ?? 0) + 1);
      prev.set(id, p);
    }
  }
  return out;
}

/* ---------- 1 退隐离册 ---------- */

test('FND587-1 孩子满龄退隐:当拍离开位置表与下行位置,行归档、库存空;之后走拍与终存都不把他写回库', () => {
  const { r, kidId, bornAt } = birthRig();
  r.walk(60);
  eq(idsOf(r.live), [...DEFS.map((d) => d.id), kidId], '前置:退隐之前孩子在位置表里');
  eq(r.live.engage(kidId), true, '前置:孩子在孩子内核里');
  r.flags.noHouse = true;
  r.clock.t = bornAt + RETIRE_AGE_MS - IV;
  r.cycle();
  eq(r.clock.t, bornAt + RETIRE_AGE_MS, '前置:时钟恰在满龄线上');
  eq(r.store.getNpc(kidId), null, '行已归档');
  ok(r.store.getGenealogy(kidId) !== null, '族谱里留了档');
  eq(r.rosters.length, 2, '名册回调两次:出生、退隐');
  eq(r.rosters[1], [], '退隐那次回调的名册为空');
  eq(idsOf(r.live), DEFS.map((d) => d.id), '位置表只剩原居民');
  eq(r.live.wirePositions().map((p) => p.id), DEFS.map((d) => d.id), '下行位置也只剩原居民');
  eq(r.live.nearestTo(104.5, 104.5, 100)?.id !== kidId, true, '最近搭话对象不再是他');
  r.walk(200);
  r.live.flush();
  r.live.flush();
  eq(r.store.getNpc(kidId), null, '走 200 拍并终存两次:行没有被写回(没有幽灵行)');
  eq(r.store.listNpcs(ROOM).some((x) => x.npcId === kidId), false, '库的名册里也没有');
  eq(r.store.npcItems(kidId), [], '没有幽灵库存');
  eq(r.live.engage(kidId), false, '孩子内核已不认他');
  eq(idsOf(r.live), DEFS.map((d) => d.id), '位置表仍只有原居民');
});

/* ---------- 2 归档到名册回调之间 ---------- */

test('FND587-2 归档发生、名册回调没到(同周期归档之后抛错):窗口里孩子行不复活、库存恒空;恢复后下个周期离册', () => {
  const { r, kidId, bornAt } = birthRig({ harvest: true });
  let got = 0;
  for (let i = 0; i < 3000 && got === 0; i += 1) {
    r.walk(1);
    got = totalItems(r.store, kidId);
  }
  ok(got > 0, `前置:孩子采到了东西(库存 ${got} 件),窗口里才有幽灵库存可出`);
  r.flags.noHouse = true;
  r.clock.t = bornAt + RETIRE_AGE_MS - IV;
  r.flags.failHouses = true;
  const rostersBefore = r.rosters.length;
  r.cycle();
  eq(r.live.breedStats()?.errors, 1, '前置:这个周期在归档之后抛了错(被调度者兜住、计一次)');
  eq(r.store.getNpc(kidId), null, '前置:孩子已归档');
  ok(r.store.getGenealogy(kidId) !== null, '前置:族谱里有档');
  eq(r.rosters.length, rostersBefore, '前置:名册回调没到(孩子内核里还留着这个孩子)');
  let ghostRow = 0;
  let ghostItems = 0;
  for (let i = 0; i < 600; i += 1) {
    r.walk(1);
    if (r.store.getNpc(kidId) !== null) ghostRow += 1;
    if (totalItems(r.store, kidId) !== 0) ghostItems += 1;
  }
  r.live.flush();
  eq(ghostRow, 0, '窗口里 600 拍 + 终存:孩子行一拍都没复活');
  eq(ghostItems, 0, '窗口里 600 拍:没有一拍出现过幽灵库存');
  eq(r.store.listNpcs(ROOM).some((x) => x.npcId === kidId), false, '库的名册里没有他');
  r.flags.failHouses = false;
  r.cycle();
  eq(r.live.breedStats()?.errors, 1, '恢复后没有新错误');
  eq(r.rosters.length, rostersBefore + 1, '恢复后的周期里名册回调到了');
  eq(r.rosters[r.rosters.length - 1], [], '回调的名册为空');
  eq(idsOf(r.live), DEFS.map((d) => d.id), '位置表只剩原居民');
});

/* ---------- 3 / 4 超名额 ---------- */

const KID_BEDS: ReadonlyArray<readonly [string, string, Cell]> = [
  ['npc_kid_1', 'bed@104,104#0', { x: 104.5, y: 104.5 }],
  ['npc_kid_2', 'bed@108,104#0', { x: 108.5, y: 104.5 }],
  ['npc_kid_3', 'bed@108,104#1', { x: 108.5, y: 104.5 }],
];

test('FND587-3 超名额:22 位原居民 + 3 个孩子(名额 2)⇒ 原居民全在走、前两个孩子在走、第三个钉在床格不动且没有脑状态', () => {
  const defs = manyDefs(22);
  eq(LIVING_NPC_MAX_ACTIVE - defs.length, 2, '前置:孩子名额 = 24 − 22 = 2');
  const store = createMemoryLivingWorldStore();
  for (const [id, bed] of KID_BEDS) seedKid(store, id, T0, bed);
  const r = mk(store, { defs, house: false });
  const ids = [...defs.map((d) => d.id), 'npc_kid_1', 'npc_kid_2', 'npc_kid_3'];
  eq(idsOf(r.live), ids, '位置表:22 位原居民在前,3 个孩子按 npcId 升序在后');
  const moves = moveCounts(r, ids, 800);
  for (const d of defs) ok((moves.get(d.id) ?? 0) > 0, `${d.id}:原居民在走(名额让给孩子之前先满足原居民)`);
  ok((moves.get('npc_kid_1') ?? 0) > 0, 'npc_kid_1 在走');
  ok((moves.get('npc_kid_2') ?? 0) > 0, 'npc_kid_2 在走');
  eq(moves.get('npc_kid_3'), 0, 'npc_kid_3 没有名额:800 拍一次都没动');
  eq(posOf(r.live, 'npc_kid_3'), { x: 108.5, y: 104.5 }, 'npc_kid_3 钉在床格中心');
  eq(r.live.engage('npc_kid_1'), true, 'npc_kid_1 能搭话');
  eq(r.live.engage('npc_kid_2'), true, 'npc_kid_2 能搭话');
  eq(r.live.engage('npc_kid_3'), false, 'npc_kid_3 不在内核里,搭话回 false');
  r.live.flush();
  ok(store.getNpc('npc_kid_1')!.state.brain !== undefined, 'npc_kid_1 终存有脑状态');
  ok(store.getNpc('npc_kid_2')!.state.brain !== undefined, 'npc_kid_2 终存有脑状态');
  eq(store.getNpc('npc_kid_3')!.state.brain, undefined, 'npc_kid_3 没有脑状态(没入册,内核没碰它)');
  eq(listBredChildren(store, ROOM).map((c) => c.npcId), ['npc_kid_1', 'npc_kid_2', 'npc_kid_3'], '三个孩子都还是名册里的孩子');
});

test('FND587-4 原居民 24 位占满硬帽(名额 0):孩子留在床格、没有脑状态、不能搭话,24 位原居民一位不少', () => {
  const defs = manyDefs(24);
  eq(LIVING_NPC_MAX_ACTIVE - defs.length, 0, '前置:孩子名额 = 0');
  const store = createMemoryLivingWorldStore();
  seedKid(store, 'npc_kid_1', T0, 'bed@104,104#0');
  const r = mk(store, { defs, house: false });
  const ids = [...defs.map((d) => d.id), 'npc_kid_1'];
  eq(idsOf(r.live), ids, '位置表 24 + 1');
  const moves = moveCounts(r, ids, 800);
  for (const d of defs) ok((moves.get(d.id) ?? 0) > 0, `${d.id}:原居民在走`);
  eq(moves.get('npc_kid_1'), 0, '孩子没有名额:一次都没动');
  eq(posOf(r.live, 'npc_kid_1'), { x: 104.5, y: 104.5 }, '钉在床格中心');
  eq(r.live.engage('npc_kid_1'), false, '搭话回 false');
  r.live.flush();
  eq(store.getNpc('npc_kid_1')!.state.brain, undefined, '没有脑状态');
});

test('FND587-8 原居民超过硬帽(26 位,名额钳在 0 而不是 −2):3 个孩子全留在床格,不因负名额被 slice 放进内核', () => {
  const defs = manyDefs(26);
  ok(defs.length > LIVING_NPC_MAX_ACTIVE, '前置:原居民数超过人口硬帽');
  const store = createMemoryLivingWorldStore();
  for (const [id, bed] of KID_BEDS) seedKid(store, id, T0, bed);
  const r = mk(store, { defs, house: false });
  const kidIds = KID_BEDS.map(([id]) => id);
  eq(idsOf(r.live), [...defs.map((d) => d.id), ...kidIds], '位置表 26 + 3');
  const moves = moveCounts(r, kidIds, 800);
  for (const id of kidIds) eq(moves.get(id), 0, `${id}:没有名额,800 拍一次都没动`);
  for (const id of kidIds) eq(r.live.engage(id), false, `${id}:搭话回 false`);
  r.live.flush();
  for (const id of kidIds) eq(store.getNpc(id)!.state.brain, undefined, `${id}:没有脑状态`);
});

/* ---------- 5 名额让出 ---------- */

test('FND587-5 名额让出:最前面的孩子退隐 ⇒ 排队的孩子顶上并开始走,退隐者离开位置表', () => {
  const defs = manyDefs(22);
  const store = createMemoryLivingWorldStore();
  seedKid(store, 'npc_kid_a', T0 - (RETIRE_AGE_MS - 2 * IV), 'bed@104,104#0');
  seedKid(store, 'npc_kid_b', T0, 'bed@108,104#0');
  seedKid(store, 'npc_kid_c', T0, 'bed@108,104#1');
  const r = mk(store, { defs, house: false });
  const before = [...defs.map((d) => d.id), 'npc_kid_a', 'npc_kid_b', 'npc_kid_c'];
  eq(idsOf(r.live), before, '前置:位置表 22 + 3');
  const m0 = moveCounts(r, ['npc_kid_a', 'npc_kid_b', 'npc_kid_c'], 400);
  ok((m0.get('npc_kid_a') ?? 0) > 0 && (m0.get('npc_kid_b') ?? 0) > 0, '前置:a、b 在走');
  eq(m0.get('npc_kid_c'), 0, '前置:c 排队,没动');
  r.cycle();
  eq(r.rosters.length, 0, '第一个周期:还没到满龄,名册没变');
  r.cycle();
  eq(store.getNpc('npc_kid_a'), null, '第二个周期:a 满龄退隐');
  eq(r.rosters.length, 1, '名册回调一次');
  eq(r.rosters[0]!.map((c) => c.npcId), ['npc_kid_b', 'npc_kid_c'], '回调的名册 = b、c');
  eq(idsOf(r.live), [...defs.map((d) => d.id), 'npc_kid_b', 'npc_kid_c'], '位置表:a 走了,b、c 在');
  const m1 = moveCounts(r, ['npc_kid_b', 'npc_kid_c'], 800);
  ok((m1.get('npc_kid_b') ?? 0) > 0, 'b 接着走');
  ok((m1.get('npc_kid_c') ?? 0) > 0, 'c 顶上名额、开始走');
  eq(r.live.engage('npc_kid_c'), true, 'c 现在能搭话');
  r.live.flush();
  ok(store.getNpc('npc_kid_c')!.state.brain !== undefined, 'c 终存有脑状态');
});

/* ---------- 6 幽灵行过滤 ---------- */

test('FND587-6 库里非名册非孩子的行仍被过滤:手写大人 / 手写 CHILD / 缺床位的 CHILD / RETIRED 都不入内核、不拆格子、行原样', () => {
  const store = createMemoryLivingWorldStore();
  const brain = { v: 1, x: 104.5, y: 104.5, homeX: 104.5, homeY: 104.5, hp: 1, hunger: 0.3, energy: 0.9, social: 0.3, behavior: 'PATROL' };
  const base: Omit<NpcRow, 'npcId' | 'name' | 'stage' | 'state'> = {
    roomId: ROOM, level: 3, xp: 5, classes: {}, traits: [], parents: [], homeRoomId: null,
  };
  store.upsertNpc({ ...base, npcId: 'npc_ghost_adult', name: '幽灵大人', stage: 'ADULT', state: { brain } });
  store.adjustNpcItem('npc_ghost_adult', BERRY, 3);
  store.upsertNpc({ ...base, npcId: 'npc_ghost_child', name: '手写孩子', stage: 'CHILD', state: { brain } });
  store.upsertNpc({
    ...base, npcId: 'npc_ghost_nobed', name: '缺床位', stage: 'CHILD',
    state: { brain, breed: { bornAtMs: T0 } },
  });
  store.upsertNpc({
    ...base, npcId: 'npc_ghost_retired', name: '已退隐', stage: 'RETIRED',
    state: { brain, breed: { bornAtMs: T0, bed: { homeRoomId: 'room@100,100', bedKey: 'bed@108,104#1' } } },
  });
  seedKid(store, 'npc_kid_ok', T0, 'bed@104,104#0');
  const ghosts = ['npc_ghost_adult', 'npc_ghost_child', 'npc_ghost_nobed', 'npc_ghost_retired'];
  const snap = (): string => JSON.stringify(ghosts.map((g) => [store.getNpc(g), store.npcItems(g)]));
  const before = snap();
  const r = mk(store, { harvest: true, house: false });
  eq(idsOf(r.live), [...DEFS.map((d) => d.id), 'npc_kid_ok'], '位置表只有原居民与那一个合法孩子');
  eq(listBredChildren(store, ROOM).map((c) => c.npcId), ['npc_kid_ok'], '库里被认作孩子的只有 npc_kid_ok');
  const moves = moveCounts(r, ['npc_kid_ok'], 1200);
  ok((moves.get('npc_kid_ok') ?? 0) > 0, '合法孩子在走');
  r.live.flush();
  eq(snap(), before, '四个幽灵行(含库存)逐字节原样:没被内核载入、没被终存写回、没去采集');
  for (const g of ghosts) eq(r.live.engage(g), false, `${g} 搭话回 false`);
  eq(r.live.positions().some((p) => ghosts.includes(p.id)), false, '位置表里没有幽灵');
});

/* ---------- 7 重载不瞬移 ---------- */

test('FND587-7 名册变化(第二个孩子出生)那一拍,第一个孩子位置连续:只多走一步,不被拉回上次落库点', () => {
  const { r, kidId, bornAt } = birthRig();
  const saved = (): { x: number; y: number } => r.store.getNpc(kidId)!.state.brain as { x: number; y: number };
  let far = 0;
  for (let i = 0; i < 2000 && far <= 2; i += 1) {
    r.walk(1);
    const p = posOf(r.live, kidId)!;
    far = Math.hypot(p.x - saved().x, p.y - saved().y);
  }
  ok(far > 2, `前置:孩子当前位置离上次落库点 ${far.toFixed(2)} 格 > 2(否则「被拉回落库点」测不出来)`);
  const before = posOf(r.live, kidId)!;
  const savedAt = saved();
  seedKid(r.store, 'npc_kid_zz', bornAt, 'bed@108,104#0');
  r.flags.noHouse = true;
  r.cycle();
  eq(r.rosters.length, 2, '名册回调第二次:多了一个孩子');
  eq(r.rosters[1]!.map((c) => c.npcId), [kidId, 'npc_kid_zz'].sort(), '回调带全量孩子名册');
  const after = posOf(r.live, kidId)!;
  const step = Math.hypot(after.x - before.x, after.y - before.y);
  const back = Math.hypot(after.x - savedAt.x, after.y - savedAt.y);
  ok(step <= 1, `重载那一拍只走一步(实测 ${step.toFixed(3)} 格 ≤ 1)`);
  ok(back > 1, `没有被拉回上次落库点(离落库点仍 ${back.toFixed(2)} 格 > 1)`);
  eq(posOf(r.live, 'npc_kid_zz'), { x: 108.5, y: 104.5 }, '新孩子站在自己的床格中心');
  const moves = moveCounts(r, ['npc_kid_zz'], 800);
  ok((moves.get('npc_kid_zz') ?? 0) > 0, '新孩子接着走');
});

/* ---------- 8 终存 ---------- */

test('FND587-9 终存写的是孩子此刻的位置:落库节流线之前库里仍是入册时的床格,flush 之后才是当前位置', () => {
  const { r, kidId } = birthRig();
  const brainOf = (): { x: number; y: number } => r.store.getNpc(kidId)!.state.brain as { x: number; y: number };
  /* 内核每 NPC_PERSIST_MIN_GAP_MS 才有资格写一次库(且要漂移够远):留 4 拍余量,保证这段时间里内核没有自己写过。 */
  const capTicks = Math.floor(NPC_PERSIST_MIN_GAP_MS / NPC_TICK_MS) - 4;
  let left = false;
  for (let i = 0; i < capTicks && !left; i += 1) {
    r.walk(1);
    const p = posOf(r.live, kidId)!;
    left = Math.hypot(p.x - 104.5, p.y - 104.5) > 0.5;
  }
  ok(left, `前置:落库节流线(${capTicks} 拍)之前孩子已离开床格`);
  const before = brainOf();
  eq([before.x, before.y], [104.5, 104.5], '节流线之前库里的脑状态还是入册时的床格(内核没有逐拍写库)');
  r.live.flush();
  const after = brainOf();
  const cur = posOf(r.live, kidId)!;
  ok(Math.hypot(after.x - cur.x, after.y - cur.y) < 0.01, `flush 之后库里的位置 = 孩子此刻的位置(差 ${Math.hypot(after.x - cur.x, after.y - cur.y).toFixed(4)} 格)`);
  ok(Math.hypot(after.x - 104.5, after.y - 104.5) > 0.5, 'flush 之后库里的位置已不是床格');
});

/* ---------- 9 名册变了但入册的那一批没变 ---------- */

test('FND587-10 名册变了、入册的那一批没变(名额之外的第三个孩子出生):孩子内核不重载,在走的两个孩子位置链与对照逐位相同', () => {
  const run = (third: boolean) => {
    const defs = manyDefs(22);
    const store = createMemoryLivingWorldStore();
    seedKid(store, 'npc_kid_a', T0, 'bed@104,104#0');
    seedKid(store, 'npc_kid_b', T0, 'bed@108,104#0');
    const r = mk(store, { defs, house: false });
    /* 先走一段:让两个孩子的位置带着没取整的小数(重载会把位置落成两位小数,位置链立刻不同)。 */
    r.walk(200);
    if (third) seedKid(store, 'npc_kid_c', T0, 'bed@108,104#1');
    r.cycle();
    const h = createHash('sha256');
    let moves = 0;
    let prev = posOf(r.live, 'npc_kid_a')!;
    for (let i = 0; i < 600; i += 1) {
      r.walk(1);
      const a = posOf(r.live, 'npc_kid_a')!;
      h.update(JSON.stringify([a, posOf(r.live, 'npc_kid_b')]));
      if (a.x !== prev.x || a.y !== prev.y) moves += 1;
      prev = a;
    }
    return {
      chain: h.digest('hex'), moves, rosters: r.rosters.length,
      cPos: posOf(r.live, 'npc_kid_c'), cEngage: r.live.engage('npc_kid_c'),
    };
  };
  const ctl = run(false);
  const b = run(true);
  eq(ctl.rosters, 0, '对照:没有第三个孩子 ⇒ 名册没变、回调一次都没有');
  eq(b.rosters, 1, '第三个孩子出生:名册回调恰好一次(回调确实到了,下面的「没重载」才有意义)');
  ok(ctl.moves >= 20, `对照里孩子 a 在走(位置变了 ${ctl.moves} 次 ≥ 20)`);
  eq(b.chain, ctl.chain, '名额之外多一个孩子:孩子 a、b 的位置链与对照逐位相同(孩子内核没有因此重载)');
  eq(b.cPos, { x: 108.5, y: 104.5 }, '第三个孩子没有名额:站在床格中心');
  eq(b.cEngage, false, '第三个孩子不在内核里:搭话回 false');
});

/* ---------- 10 名额被挤掉 ---------- */

test('FND587-11 名额被挤掉:名册前面来了新孩子,原先在走的最后一个孩子回床格站桩、搭话回 false', () => {
  const defs = manyDefs(22);
  const store = createMemoryLivingWorldStore();
  seedKid(store, 'npc_kid_b', T0, 'bed@108,104#0');
  seedKid(store, 'npc_kid_c', T0, 'bed@108,104#1');
  const r = mk(store, { defs, house: false });
  const m0 = moveCounts(r, ['npc_kid_b', 'npc_kid_c'], 300);
  ok((m0.get('npc_kid_b') ?? 0) > 0 && (m0.get('npc_kid_c') ?? 0) > 0, '前置:b、c 都在走');
  seedKid(store, 'npc_kid_a', T0, 'bed@104,104#0');
  r.cycle();
  eq(r.rosters.length, 1, '名册回调一次');
  eq(r.rosters[0]!.map((c) => c.npcId), ['npc_kid_a', 'npc_kid_b', 'npc_kid_c'], '回调带全量名册(3 个孩子)');
  eq(idsOf(r.live), [...defs.map((d) => d.id), 'npc_kid_a', 'npc_kid_b', 'npc_kid_c'], '位置表 22 + 3,孩子按 npcId 升序');
  eq(posOf(r.live, 'npc_kid_c'), { x: 108.5, y: 104.5 }, 'c 被挤出名额,回床格中心');
  const m1 = moveCounts(r, ['npc_kid_a', 'npc_kid_b', 'npc_kid_c'], 600);
  ok((m1.get('npc_kid_a') ?? 0) > 0, 'a 顶上名额、在走');
  ok((m1.get('npc_kid_b') ?? 0) > 0, 'b 接着走');
  eq(m1.get('npc_kid_c'), 0, 'c 没有名额:600 拍一次都没动');
  eq(r.live.engage('npc_kid_a'), true, 'a 能搭话');
  eq(r.live.engage('npc_kid_b'), true, 'b 能搭话');
  eq(r.live.engage('npc_kid_c'), false, 'c 不在内核里,搭话回 false');
});

/* ---------- 11 入册抛错后重试 ---------- */

test('FND587-12 孩子入册抛错:本次回调失败(位置表里还没有他),下个周期重试成功后才开始走', () => {
  const raw = createMemoryLivingWorldStore();
  const flags = { failSeed: false };
  /* 只在给 npc_kid_new 落床格脑状态那一步抛错(调度者自己的写、原居民的写都不受影响)。 */
  const store: LivingWorldStore = {
    ...raw,
    upsertNpc: (row) => {
      if (flags.failSeed && row.npcId === 'npc_kid_new' && row.state.brain !== undefined) throw new Error('入册落脑状态炸了(587 注入)');
      raw.upsertNpc(row);
    },
  };
  const r = mk(store, { house: false });
  r.walk(1);
  seedKid(store, 'npc_kid_new', T0, 'bed@104,104#0');
  flags.failSeed = true;
  r.cycle();
  eq(r.live.breedStats()?.errors, 1, '这个周期的名册回调抛了错,被调度者兜住、计一次');
  ok((r.live.breedStats()?.lastError ?? '').includes('入册落脑状态炸了'), 'lastError 留下原因');
  eq(r.rosters.length, 0, '抛在入册那一步:没有转给装配层');
  eq(idsOf(r.live), DEFS.map((d) => d.id), '位置表里还没有他');
  eq(r.live.engage('npc_kid_new'), false, '孩子内核不认他');
  flags.failSeed = false;
  r.cycle();
  eq(r.live.breedStats()?.errors, 1, '重试成功:没有新错误');
  eq(r.rosters.length, 1, '重试成功:名册回调到了装配层');
  eq(idsOf(r.live), [...DEFS.map((d) => d.id), 'npc_kid_new'], '位置表有他了');
  const m = moveCounts(r, ['npc_kid_new'], 400);
  ok((m.get('npc_kid_new') ?? 0) > 0, '重试成功之后他在走(不是因为「指纹已更新」被当成没变而一直站桩)');
  eq(r.live.engage('npc_kid_new'), true, '孩子内核认他');
});

report('WS-FND-587-kid-walk-roster');

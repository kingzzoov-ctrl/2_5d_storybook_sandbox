/**
 * WS-FND-507 · a7impl 步 2:繁衍调度者接进快脑 `createNpcLive` 的接线口径。
 *
 * ## 接线口径
 * ```text
 *   createNpcLive(world, defs, room, seed, persistentStore?, breed?)
 *     · 只有「持久库 + breed」两者齐备才建调度者;缺省(不传 breed)与步 1 之后逐位相同,breedStats() === null
 *     · 调度者拿未过滤的居民库(看得到孩子);原居民的内核仍只看名册里的人,对外的 livingStore() 也只列原居民
 *     · 旧口径(WALK 车道前):孩子不进快脑、不会被当巡逻居民满镇走。WALK 车道改为:孩子由第二个内核实例带着走,
 *       在 positions() 里、engage 对孩子返回 true;依据是用户第三批裁决「要让孩子走动」(进名册会满镇巡逻那条取舍被推翻)。
 *     · engage:原居民内核与孩子内核都认才返回 true;调度者不记任何互动(「无人搭话即退隐」规则已删),搭话与否都不影响退隐
 *     · 调度者出错不冻快脑;居民库处在故障态时不驱动调度者(它和内核写的是同一个库)
 * ```
 *
 * ## 守的是
 *   1  缺省:不传 breed ⇒ breedStats() === null(带库不带 breed 也一样)
 *   2  传了 breed 没传库 ⇒ breedStats() === null,房间读口从不被调
 *   3  持久库 + breed ⇒ 调度者在位:起始 cycles = 0、errors = 0
 *   4  无房子的世界里带 breed 与不带逐位相同(stateHash / 位置哈希 / persists),且调度者真的跑了 ≥ 10 周期
 *   5  孩子在孩子内核里:在 positions()(排在原居民之后)、不在 livingStore().listNpcs()、flush() 后行里有床格出发的 state.brain、床位原样
 *      (旧口径:孩子不在 positions()、flush 后没有 state.brain;WALK 车道依据用户第三批裁决「要让孩子走动」改向)
 *   6  engage:孩子与居民都返回 true;搭没搭话的孩子都越过旧「无人搭话」线(14 游戏日)仍在,满 RETIRE_AGE_MS 才一起退隐;
 *      原居民一个不退;退隐后名册回调为空(旧口径:孩子 engage 返回 false;同上依据改向)
 *   7  调度者抛错不冻快脑:storeHealth().failing === false、errors ≥ 1、内核照常推进
 *   8  居民库故障态时不驱动调度者(周期数不涨),库恢复后接着跑
 *
 * 帧口径:每个「拍」喂 4 个连续快帧(32Hz → 8Hz,恰含一个整拍);调度者读的墙钟由测试自己拨。
 *
 * 运行:`tsx tests/WS-FND-507-npc-live-breed-wiring.test.ts`
 */

import { createHash } from 'node:crypto';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createNpcLive } from '../server/src/npc/npc_live.ts';
import type { NpcLive, NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import type { BreedDriverOptions } from '../server/src/npc/breed_driver.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import { GAME_DAY_MS, RETIRE_AGE_MS, readBreedState, withBreedState } from '../server/src/npc/npc_breed.ts';

/* 动态引入并兜底「模块不存在」:改前代码没有这个文件,要红在具名断言上,而不是整进程崩(照 WS-FND-311)。 */
const drvMod = await import('../server/src/npc/breed_driver.ts').then((m) => m, () => null);
function need<T>(m: T | null, what: string): T {
  if (m === null) throw new Error(`${what} 不存在(改前代码没有这个文件)`);
  return m;
}
const IV = (): number => need(drvMod, 'breed_driver.ts').BREED_DRIVER_INTERVAL_MS;

const ROOM = 'r_a7impl_507';
const SEED = 7;
const T0 = 100 * GAME_DAY_MS;
const WSIZE = 200;

type Cell = { x: number; y: number };

/** 六位居民,家点同 WS-FND-255 的 WDEFS。 */
const DEFS: readonly NpcDef[] = [
  ['npc_w_c', 107, 113], ['npc_w_a', 105, 105], ['npc_w_e', 109, 109],
  ['npc_w_b', 111, 107], ['npc_w_d', 115, 111], ['npc_w_p', 28, 24],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'],
}));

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

interface RigOpts {
  store?: LivingWorldStore;
  breed?: boolean;
  houses?: () => Cell[][];
}

interface Rig {
  live: NpcLive;
  clock: { t: number };
  houseCalls: { n: number };
  rosters: unknown[][];
  /** 推进 n 个拍;每拍先把墙钟拨 stepMs,再喂 4 个连续快帧。 */
  beat(n: number, stepMs: number): void;
}

function mk(o: RigOpts): Rig {
  const clock = { t: T0 };
  const houseCalls = { n: 0 };
  const rosters: unknown[][] = [];
  const houses = o.houses ?? ((): Cell[][] => []);
  const breed: BreedDriverOptions | undefined = o.breed === true
    ? {
      houses: () => { houseCalls.n += 1; return houses(); },
      objAt: () => 0,
      nowMs: () => clock.t,
      onRoster: (c) => { rosters.push(c); },
    }
    : undefined;
  const live = createNpcLive(mkWorld(), DEFS, ROOM, SEED, o.store, breed);
  let frame = 0;
  return {
    live, clock, houseCalls, rosters,
    beat(n: number, stepMs: number): void {
      for (let i = 0; i < n; i += 1) {
        clock.t += stepMs;
        for (let k = 0; k < 4; k += 1) { frame += 1; live.tick(frame); }
      }
    },
  };
}

/** 库里预置一个繁衍出来的孩子(带出生时刻与床位),不经内核。 */
function seedKid(store: LivingWorldStore, npcId: string, bornAtMs: number, bedKey: string): void {
  const row: NpcRow = {
    npcId, roomId: ROOM, name: `孩子${npcId}`, stage: 'CHILD', level: 1, xp: 0,
    classes: {}, traits: [], parents: [], homeRoomId: null,
    state: withBreedState({}, { bornAtMs, bed: { homeRoomId: 'room@4,4', bedKey } }),
  };
  store.upsertNpc(row);
}

const posSha = (live: NpcLive): string =>
  createHash('sha1').update(JSON.stringify(live.positions())).digest('hex').slice(0, 16);

/* ---------- 1~3 在位条件 ---------- */

test('FND507-1 缺省:不传 breed ⇒ breedStats() === null(带库不带 breed 也一样)', () => {
  const bare = mk({});
  bare.beat(5, 1000);
  eq(bare.live.breedStats(), null, '内存库、不传 breed');
  const withStore = mk({ store: createMemoryLivingWorldStore() });
  withStore.beat(5, 1000);
  eq(withStore.live.breedStats(), null, '持久库、不传 breed');
});

test('FND507-2 传了 breed 没传库 ⇒ breedStats() === null,房间读口从不被调', () => {
  const r = mk({ breed: true });
  r.beat(60, IV());
  eq(r.live.breedStats(), null, '内存库没有调度者');
  eq(r.houseCalls.n, 0, 'houses() 从不被调');
});

test('FND507-3 持久库 + breed ⇒ 调度者在位:起始 cycles = 0、errors = 0', () => {
  const r = mk({ store: createMemoryLivingWorldStore(), breed: true });
  const s = r.live.breedStats();
  ok(s !== null, '调度者在位');
  eq(s?.cycles, 0, '起始周期 0');
  eq(s?.errors, 0, '起始错误 0');
  eq(s?.lastError, null, '起始无错误原因');
});

/* ---------- 4 缺省逐位相同 ---------- */

test('FND507-4 无房子的世界里带 breed 与不带逐位相同,且调度者真的跑了 ≥ 10 周期', () => {
  const a = mk({ store: createMemoryLivingWorldStore() });
  const b = mk({ store: createMemoryLivingWorldStore(), breed: true });
  a.beat(120, 15_000);
  b.beat(120, 15_000);
  const cycles = b.live.breedStats()?.cycles ?? -1;
  ok(cycles >= 10, `调度者真的跑了(实测 ${cycles} 个周期),免得判据空转`);
  eq(b.live.stateHash(), a.live.stateHash(), '内核状态哈希逐位相同');
  eq(posSha(b.live), posSha(a.live), '居民位置逐位相同');
  eq(b.live.stats().persists, a.live.stats().persists, '内核 persists 相同');
  ok(b.houseCalls.n >= 10, '每个周期都读了房间');
});

/* ---------- 5 孩子在孩子内核里(旧口径「不进快脑」,WALK 车道改向) ---------- */

test('FND507-5 孩子在孩子内核里:在 positions()(排在原居民之后)、不在 livingStore() 视图、flush 后有 state.brain', () => {
  const base = createMemoryLivingWorldStore();
  seedKid(base, 'npc_kid_a', T0, 'bed@6,6#0');
  const r = mk({ store: base, breed: true });
  r.beat(30, IV());
  eq(r.live.positions().map((p) => p.id), [...DEFS.map((d) => d.id), 'npc_kid_a'], '位置表是六位居民,孩子排在最后');
  eq(r.live.livingStore().listNpcs(ROOM).some((x) => x.npcId === 'npc_kid_a'), false, '对外的名册视图仍只列原居民,看不到孩子');
  r.live.flush();
  const row = base.getNpc('npc_kid_a');
  ok(row !== null, '孩子行还在库里');
  ok((row?.state as Record<string, unknown>).brain !== undefined, '终存给孩子写了快脑状态');
  eq(readBreedState(row!.state).bed, { homeRoomId: 'room@4,4', bedKey: 'bed@6,6#0' }, '床位原样');
  eq(row?.stage, 'CHILD', '30 分钟远不到成长期,仍是孩子');
});

/* ---------- 6 engage 不影响退隐 ---------- */

test('FND507-6 engage:孩子 true、居民 true;engage 不影响退隐 —— 搭没搭话的孩子都留到满龄才一起退,居民一个不退', () => {
  const base = createMemoryLivingWorldStore();
  seedKid(base, 'npc_kid_1', T0, 'bed@6,6#0');
  seedKid(base, 'npc_kid_2', T0, 'bed@8,6#0');
  const r = mk({ store: base, breed: true });
  const iv = IV();
  r.beat(2, iv);
  /* 旧「无人搭话」线 = 14 个游戏日:在线前 10 拍搭 kid_1 与居民各一次,再走到线上。 */
  const oldIdleLine = T0 + 14 * GAME_DAY_MS;
  r.clock.t = oldIdleLine - 10 * iv;
  eq(r.live.engage('npc_kid_1'), true, '孩子在孩子内核里:原居民内核不认、孩子内核认,返回 true');
  eq(r.live.engage('npc_w_a'), true, '居民:内核认,返回 true');
  r.beat(1, 10 * iv);
  eq(r.clock.t, oldIdleLine, '时钟恰在旧「无人搭话」退隐线上');
  for (const id of ['npc_kid_1', 'npc_kid_2']) eq(base.getNpc(id)?.stage, 'ADULT', `${id}:过了旧线仍在(没搭话的也不退),且已长成`);
  eq(r.rosters.length, 0, '没有任何退隐 ⇒ 名册不回调');

  /* 满龄:两个孩子一起按 AGE 退隐;差一拍仍在。 */
  r.clock.t = T0 + RETIRE_AGE_MS - 2 * iv;
  r.beat(1, iv);
  for (const id of ['npc_kid_1', 'npc_kid_2']) eq(base.getNpc(id)?.stage, 'ADULT', `${id}:满龄前一拍仍在`);
  r.beat(1, iv);
  eq(r.clock.t, T0 + RETIRE_AGE_MS, '时钟恰在满龄线上');
  for (const id of ['npc_kid_1', 'npc_kid_2']) {
    eq(base.getNpc(id), null, `${id}:满 RETIRE_AGE_MS 退隐(行已归档)`);
    ok(base.getGenealogy(id) !== null, `${id}:族谱里留了档`);
  }
  for (const d of DEFS) eq(base.getNpc(d.id)?.stage, 'ADULT', `${d.id} 原居民一个不退`);
  eq(r.rosters.length, 1, '名册只回调一次(退隐那一刻)');
  eq(r.rosters[0], [], '回调的名册为空');
});

/* ---------- 7 调度者抛错不冻快脑 ---------- */

test('FND507-7 调度者抛错不冻快脑:failing 为 false、errors ≥ 1、内核照常推进', () => {
  const r = mk({
    store: createMemoryLivingWorldStore(), breed: true,
    houses: () => { throw new Error('房间扫描炸了(507 注入)'); },
  });
  r.beat(40, IV());
  const s = r.live.breedStats();
  ok((s?.errors ?? 0) >= 1, `错误被计数(实测 ${s?.errors})`);
  ok((s?.lastError ?? '').includes('房间扫描炸了'), 'lastError 留下原因');
  eq(r.live.storeHealth().failing, false, '居民库没被误判成故障态');
  eq(r.live.stats().ticks, 40, '内核 40 拍一拍不少');
});

/* ---------- 8 库故障态不驱动调度者 ---------- */

/** 能一键「变坏」的居民库:getNpc / upsertNpc 抛错(内核的持久化走这两个口)。 */
function poisonable(): { store: LivingWorldStore; poison: { on: boolean } } {
  const real = createMemoryLivingWorldStore();
  const poison = { on: false };
  const store: LivingWorldStore = {
    ...real,
    getNpc: (id) => {
      if (poison.on) throw new Error('SQLITE_IOERR: disk I/O error (507 注入)');
      return real.getNpc(id);
    },
    upsertNpc: (row) => {
      if (poison.on) throw new Error('SQLITE_IOERR: disk I/O error (507 注入)');
      real.upsertNpc(row);
    },
  };
  return { store, poison };
}

test('FND507-8 居民库故障态时不驱动调度者(周期数不涨),库恢复后接着跑', () => {
  const { store, poison } = poisonable();
  const r = mk({ store, breed: true });
  const iv = IV();
  r.beat(60, iv);
  const healthyCycles = r.live.breedStats()?.cycles ?? -1;
  ok(healthyCycles >= 10, `健康时调度者在跑(实测 ${healthyCycles} 个周期)`);

  poison.on = true;
  let guard = 0;
  while (!r.live.storeHealth().failing && guard < 400) { r.beat(1, iv); guard += 1; }
  ok(r.live.storeHealth().failing, `前置:居民库坏了之后内核进入故障态(等了 ${guard} 拍)`);

  let snap = -1;
  let failingBeats = 0;
  for (let i = 0; i < 60; i += 1) {
    r.beat(1, iv);
    const cycles = r.live.breedStats()?.cycles ?? -1;
    if (r.live.storeHealth().failing) {
      if (snap >= 0) eq(cycles, snap, `故障态第 ${failingBeats + 1} 拍:周期数不涨`);
      snap = cycles;
      failingBeats += 1;
    } else {
      snap = -1;
    }
  }
  ok(failingBeats >= 10, `故障态持续了足够多的拍(实测 ${failingBeats})`);

  poison.on = false;
  const before = r.live.breedStats()?.cycles ?? -1;
  guard = 0;
  while (r.live.storeHealth().failing && guard < 100) { r.beat(1, iv); guard += 1; }
  eq(r.live.storeHealth().failing, false, '库好了之后退出故障态');
  r.beat(5, iv);
  ok((r.live.breedStats()?.cycles ?? -1) > before, '退出故障态后调度者接着跑');
});

report('WS-FND-507-npc-live-breed-wiring');

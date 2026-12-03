/**
 * WS-FND-306 · 怪的 AOI 休眠(GAME-VISION G12)。
 *
 * 守的是「玩家离怪很远时,怪真的睡着(零 AI 调用);玩家走近时,怪醒着」。修前 `syncPlayers` 把
 * `physics.bodies` 里**全部**刚体(含怪)喂给 AOI 的玩家表,怪的 afk 恒 false ⇒ 每只怪都是「自己的玩家」,
 * 永远在自己的唤醒距离里 ⇒ 休眠对怪失效;而 `aoi.moveMob` 全仓没有生产调用 ⇒ AOI 里登记的怪坐标一直是刷出点。
 *
 * 修法是成对的两半(缺一半都会出事):
 *   (a) 怪不进 AOI 玩家表(过滤放在 `aoi.setPlayers` 调用处,走池缓冲,不动 `this.players` —— `resolveMobStrikes` 还读它);
 *   (c) `aoi.moveMob` 跟着怪的**活坐标**(`rt.x / rt.y`,不是物理刚体坐标:刚体不跟怪走是 G11)走。
 *   只上 (a) 会让登记坐标过期暴露:怪在玩家 28 格内却因登记点在 32 格外而睡着(量面实测 56 个测点里 3 个误睡)。
 *
 * 登记坐标的三条写入路径(逐条有判据):
 *   1 8Hz 块里 `tickMobs` 之后,对本拍被推进的怪(`lastMobTicks`)同步一次 —— (iii) / (viii);
 *   2 物理世界里刚体被顶开、被挤走:刚体不写 `rt`,登记坐标跟 `rt`(= 客户端看到的位置)走 —— (iii) 的活坐标口径;
 *   3 读档恢复 `restoreRoomRuntimeFromDb` 直接写 `rt.x / rt.y`:睡着的怪不会被 `tickMobs` 推进、也就等不到路径 1,
 *     所以恢复段自己同步 —— (vi)。
 *   尸体:`lastMobTicks` ⊂ `activeMobs` ⊂ AOI 登记,`moveMob` 对未登记的 id 会**重新登记**(aoi.ts),
 *     所以收尸后绝不能再有人对它调 —— (v) 逐相位钉收尸后 AOI 无残项。
 *
 * ⚠️ 32~38 格这一圈的现状(判据 (vii) 钉死,不是本轮要改的):营地 38 格开张(`CAMP_WAKE_DIST`),AOI 32 格唤醒
 *   (`AOI_WAKE_DISTANCE`,契约写明「距离 > 32 无迟滞冻结」)⇒ 玩家站在营地 32~38 格时,营地开着、怪刷出来了,
 *   但怪在 AOI 32 格外 ⇒ 站桩不动。不改任何距离常量;要改请动 aoi 的距离 / 每怪半径并同步改 (vii)。
 *
 * 运行:`tsx tests/WS-FND-306-mob-aoi-sleep.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { DamageKind } from '../server/src/mobs/behaviors.ts';
import { AOI_WAKE_DISTANCE } from '../server/src/mobs/aoi.ts';
import { CAMP_WAKE_DIST, planCamps, type MobCamp } from '../server/src/mobs/camps.ts';
import { MOB_CORPSE_FRAMES } from '../server/src/mobs/host.ts';
import { FAST_PER_SLOW, WorldSim } from '../server/src/sim/world_sim.ts';
import { assemble, createHost } from '../server/src/index.ts';
import { MemoryDb } from '../server/src/db/memory_db.ts';
import { createRoom, createUser, migrate, type DbLike } from '../server/src/db/repo.ts';
import { REGION_SEA, SPAWN_POINT, overworld } from '../shared/world/overworld.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

/* ═════════════════════ 夹具 ═════════════════════ */

const SIZE = 200;

/**
 * 实例 id 一律用 #9001 以上的序号:无营地的世界里 `tickSpawn` 会随机刷怪,序号从 #1 起单调增,
 * 撞号的话刷怪器会把这里的被测怪**替换掉**(第一版探针就被它打断过:追人的野猪在第 136 个慢帧凭空换了位置)。
 */
function world(extra: Record<string, unknown> = {}): WorldSim {
  return new WorldSim({
    sizeCells: SIZE, townCenter: { x: 10, y: 10 }, seed: 7, rng: mulberry32(7), combatRng: mulberry32(8), ...extra,
  });
}

function slow(sim: WorldSim, n: number): void {
  for (let i = 0; i < n * FAST_PER_SLOW; i += 1) sim.tick();
}

function wildlifeOf(sim: WorldSim, id: string): { x: number; y: number } {
  const w = sim.listWildlife().find((m) => m.id === id);
  if (w === undefined) throw new Error(`夹具:listWildlife 里没有 ${id}`);
  return { x: w.x, y: w.y };
}

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** AOI 里这只怪的登记坐标与活坐标(`listWildlife`)差多远。 */
function registeredDrift(sim: WorldSim, id: string): number {
  const rec = sim.aoi.getMob(id);
  if (rec === undefined) return Number.NaN;
  return dist(rec, wildlifeOf(sim, id));
}

/** 私有字段的**读**视图(只读不注入)。 */
type SimView = {
  playerIds: Set<string>;
  syncPlayerObjectAllocs: number;
  aoi: { players: { id: string }[]; setPlayers: (p: readonly { id: string }[]) => void };
};
function view(sim: WorldSim): SimView {
  return sim as unknown as SimView;
}

/** 以 (cx,cy) 为心、半径 r 的整数格圆盘(营地的落脚格)。 */
function disc(cx: number, cy: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let dy = -r; dy <= r; dy += 1) {
    for (let dx = -r; dx <= r; dx += 1) if (dx * dx + dy * dy <= r * r) out.push([cx + dx, cy + dy]);
  }
  return out;
}

function readCode(relPath: string): string {
  return readFileSync(join(ROOT, relPath), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

/* ═════════════════════ 1 远处的怪休眠、近处的怪醒着 ═════════════════════ */

test('FND306-1 ★ 玩家 (20,20)、怪 (150.5,150.5):怪休眠,20 个慢帧位移 0;AOI 玩家表里只有真玩家', () => {
  const ID = 'mob_sheep#9001';
  const sim = world();
  sim.addPlayer('p1', 20, 20);
  sim.addMob(ID, 'MEADOW', 150.5, 150.5);
  slow(sim, 4);

  const real = view(sim).playerIds;
  const table = view(sim).aoi.players;
  const fake = table.filter((p) => !real.has(p.id)).map((p) => p.id);
  eq(fake.length, 0, `★ AOI 玩家表里不许有怪(实际含 ${fake.join(',')})—— 怪是「自己的玩家」正是 G12`);
  ok(!sim.aoi.isActive(ID),
    `★ 玩家离怪 ${dist({ x: 20, y: 20 }, { x: 150.5, y: 150.5 }).toFixed(1)} 格(唤醒距离 ${AOI_WAKE_DISTANCE}):怪必须休眠`);

  const w0 = wildlifeOf(sim, ID);
  slow(sim, 20);
  const w1 = wildlifeOf(sim, ID);
  eq(dist(w0, w1), 0, '★ 又过 20 个慢帧:休眠的怪一步都不挪(零 AI 调用)');
});

test('FND306-2 近处的怪醒着、会推进(正对照:过滤不能把近处的怪也睡掉)', () => {
  const ID = 'mob_sheep#9002';
  const sim = world();
  sim.addPlayer('p1', 20, 20);
  sim.addMob(ID, 'MEADOW', 30.5, 20.5);
  slow(sim, 4);
  ok(sim.aoi.isActive(ID), '★ 玩家离怪 10 格:怪醒着');

  const ticks0 = sim.mobHost.totals.ticks;
  const w0 = wildlifeOf(sim, ID);
  slow(sim, 20);
  ok(sim.mobHost.totals.ticks - ticks0 >= 20, `★ 醒着的怪每 8Hz 块被推进一次(20 个慢帧里推进 ${sim.mobHost.totals.ticks - ticks0} 次)`);
  ok(dist(w0, wildlifeOf(sim, ID)) > 0.5, '★ 近处的怪真的在动');
});

/* ═════════════════════ 2 登记坐标跟活坐标走 ═════════════════════ */

test('FND306-3 ★ 怪追人走远:登记坐标 = 活坐标(< 0.25 格),睡醒按活坐标判(不是按刷出点)', () => {
  const ID = 'mob_boar#9003';
  const sim = world();
  sim.addPlayer('p1', 20, 20);
  sim.addMob(ID, 'MEADOW', 30.5, 20.5);

  /* 玩家每 8Hz 块前进 0.4 格(3.2 格/秒),野猪追着走(量面探针:追到 190 格外,登记坐标始终停在 30.5,20.5)。 */
  let px = 20;
  let maxDrift = 0;
  for (let s = 0; s < 70; s += 1) {
    for (let i = 0; i < FAST_PER_SLOW; i += 1) {
      if (i % 4 === 0) { px = Math.min(190, px + 0.4); sim.setPlayerPos('p1', px, 20); }
      sim.tick();
    }
    maxDrift = Math.max(maxDrift, registeredDrift(sim, ID));
  }
  const live = wildlifeOf(sim, ID);
  ok(live.x - 30.5 > 60, `前置:野猪被追得离开了刷出点 60 格以上(活坐标 x=${live.x.toFixed(1)})`);
  ok(maxDrift < 0.25, `★ 追击全程登记坐标与活坐标最大偏差 ${maxDrift.toFixed(3)} 格(须 < 0.25;修前 ≈ 活坐标离刷出点的距离)`);
  ok(sim.aoi.isActive(ID), '★ 玩家就在怪身边:醒着');

  /* A 玩家落到旧刷出点旁:活坐标在 60 格外 ⇒ 必须睡(登记坐标若停在刷出点就会误醒)。 */
  sim.setPlayerPos('p1', 35, 20);
  ok(dist({ x: 35, y: 20 }, wildlifeOf(sim, ID)) > 60, '前置:怪的活坐标离玩家 60 格以上');
  slow(sim, 3);
  ok(!sim.aoi.isActive(ID), '★ A 玩家站在旧刷出点旁、怪的活坐标在 60 格外:按活坐标判 ⇒ 睡');

  /* B 玩家落到怪身边(离旧刷出点 60 格以上):必须醒(登记坐标若停在刷出点就会误睡)。 */
  const at = wildlifeOf(sim, ID);
  sim.setPlayerPos('p1', at.x - 5, 20);
  slow(sim, 3);
  ok(sim.aoi.isActive(ID), '★ B 玩家站到怪身边、离旧刷出点 60 格以上:按活坐标判 ⇒ 醒');
});

test('FND306-4 ★ afk 玩家不唤醒怪(怪也不能自己唤醒自己)', () => {
  const ID = 'mob_sheep#9004';
  const sim = world();
  sim.addPlayer('p1', 20, 20);
  sim.addMob(ID, 'MEADOW', 30.5, 20.5);
  eq(sim.setPlayerAfk('p1', true), true, '夹具:p1 打盹');
  slow(sim, 4);
  ok(!sim.aoi.isActive(ID), '★ 唯一的玩家打盹:离他 10 格的怪也不醒(手册 §2.4:打盹不维持生态模拟)');

  sim.setPlayerAfk('p1', false);
  slow(sim, 3);
  ok(sim.aoi.isActive(ID), '正对照:玩家取消打盹 ⇒ 怪醒');
});

/* ═════════════════════ 3 尸体 / 读档 ═════════════════════ */

test('FND306-5 ★ 尸体不被 moveMob 复活:四个帧相位各击杀一只,收尸后 AOI 无残项且持续无残项', () => {
  for (let phase = 0; phase < 4; phase += 1) {
    const ID = 'mob_sheep#9005';
    /* camps: [] ⇒ 营地模式(无随机刷怪),mobCount 才稳定。 */
    const sim = world({ camps: [] });
    sim.addPlayer('p1', 20, 20);
    sim.addMob(ID, 'MEADOW', 30.5, 20.5);
    slow(sim, 4);
    ok(sim.aoi.isActive(ID), `前置(相位 ${phase}):怪醒着`);
    sim.advance(phase);
    const before = sim.aoi.mobCount;

    const r = sim.damageMob(ID, 9999, DamageKind.PHYSICAL, 0);
    ok(r !== null && r.hpLoss > 0, `前置(相位 ${phase}):一击打死`);
    sim.advance(MOB_CORPSE_FRAMES + 8);
    eq(sim.aoi.getMob(ID), undefined, `★ 相位 ${phase}:收尸后 AOI 里没有它的登记`);
    eq(sim.mobHost.runtimeOf(ID), null, `相位 ${phase}:宿主里也没有`);
    eq(sim.aoi.mobCount, before - 1, `★ 相位 ${phase}:AOI 登记数恰好少一只(没被 moveMob 重新登记)`);

    slow(sim, 6);
    eq(sim.aoi.getMob(ID), undefined, `★ 相位 ${phase}:又过 6 个慢帧仍无残项(后续 8Hz 块没把尸体复活)`);
    ok(!sim.aoi.isActive(ID), `相位 ${phase}:唤醒集合里也没有`);
  }
});

test('FND306-6 ★ 读档恢复后怪的登记坐标 = 活坐标:紧接读档就对,睡醒按恢复后的位置判', () => {
  const ROOM = 'room_p306';
  const OWNER = 'u_owner';
  const SEED = 20261220;
  const T0 = 1_700_000_000_000;
  const ID = 'mob_boar#9006';

  const db = new MemoryDb();
  migrate(db, T0);
  createUser(db, { id: OWNER, displayName: 'owner', nowMs: T0 });
  createRoom(db, { id: ROOM, ownerId: OWNER, worldSeed: SEED, nowMs: T0 });
  const host = (): WorldSim => createHost({ roomId: ROOM, worldSeed: SEED, sizeCells: SIZE } as never, db as DbLike) as unknown as WorldSim;

  const a = host();
  eq(a.addMob(ID, 'MEADOW', 4, 4), 'CREATED', '夹具:一只怪');
  const rtA = a.mobHost.runtimeOf(ID);
  ok(rtA !== null, '夹具:运行时存在');
  /* 恢复坐标**刻意不对称**(x ≠ y):对称坐标(例如 100,100)下读档同步把 x / y 写反也看不出来
     (改坏验证 X03 就是这样活下来的)。 */
  if (rtA !== null) { rtA.x = 100; rtA.y = 40; }
  a.saveToDb(db as DbLike, ROOM, T0 + 1);

  /* 新 host 先按出生点造同一只怪(登记在 4,4),再读回位置(活坐标写成 100,40)。 */
  const b = host();
  eq(b.addMob(ID, 'MEADOW', 4, 4), 'CREATED', '夹具:新 host 先造同一只怪');
  eq(b.restoreRoomRuntimeFromDb(db as DbLike, ROOM).mobs, 1, '夹具:读回一只怪的位置');
  eq(b.mobHost.runtimeOf(ID)?.x, 100, '夹具:活坐标 x 已恢复到 100');
  eq(b.mobHost.runtimeOf(ID)?.y, 40, '夹具:活坐标 y 已恢复到 40');

  const rec = b.aoi.getMob(ID);
  ok(rec !== undefined && Math.hypot(rec.x - 100, rec.y - 40) < 0.25,
    `★ 紧接读档(一帧没跑):AOI 登记坐标已对上活坐标 (100,40)(登记 ${rec?.x},${rec?.y};修前停在刷出点 4,4)`);

  /* 玩家落在旧登记点旁(6,6):活坐标 (100,40) 在约 100 格外 ⇒ 睡。 */
  b.addPlayer('p1', 6, 6);
  slow(b, 3);
  ok(!b.aoi.isActive(ID), '★ 玩家在旧登记点旁、怪恢复到了约 100 格外:按恢复后的位置判 ⇒ 睡');
  /* 玩家落在恢复后的位置旁(95,40):离活坐标 5 格、离旧登记点 (4,4) 约 98 格、离 x / y 写反的登记点 (40,100) 约 81 格 ⇒ 醒。
     睡着的怪不会被推进,所以这一步只能靠读档时就同步。 */
  b.setPlayerPos('p1', 95, 40);
  slow(b, 3);
  ok(b.aoi.isActive(ID), '★ 玩家走到恢复后的位置 (100,40) 旁:醒(睡着的怪等不到 8Hz 同步,只能靠读档时同步)');
});

/* ═════════════════════ 4 营地:32~38 格站桩现状 / 主世界 ═════════════════════ */

test('FND306-7 ★ 营地 32~38 格这一圈:营地开张了但怪在 AOI 32 格外 ⇒ 站桩(现状如此,不是本轮要改的)', () => {
  const camp: MobCamp = {
    id: 'camp_t306', tier: 0, region: 'meadow', biome: 'MEADOW',
    x: 150.5, y: 100.5, radius: 1, leash: 12,
    roster: [{ mobId: 'mob_sheep', count: 3 }],
    cells: disc(150, 100, 1),
  };
  const sim = world({ camps: [camp] });
  sim.addPlayer('p1', 115.5, 100.5);          /* 离营地圆心 35 格:38 内营地开张,怪离玩家 33.6~36.4 格 */
  slow(sim, 6);
  const ws = sim.listWildlife();
  eq(ws.length, 3, `前置:营地在 ${CAMP_WAKE_DIST} 格内开张,刷出 3 只`);
  const near = ws.map((w) => dist(w, { x: 115.5, y: 100.5 }));
  ok(near.every((d) => d > AOI_WAKE_DISTANCE && d < CAMP_WAKE_DIST),
    `前置:3 只怪都落在 ${AOI_WAKE_DISTANCE}~${CAMP_WAKE_DIST} 格这一圈(${near.map((d) => d.toFixed(1)).join(',')})`);

  const before = ws.map((w) => ({ id: w.id, x: w.x, y: w.y }));
  slow(sim, 20);
  for (const b of before) {
    ok(!sim.aoi.isActive(b.id),
      `★ 现状如此:营地 ${CAMP_WAKE_DIST} 格开张、AOI ${AOI_WAKE_DISTANCE} 格唤醒 ⇒ ${b.id} 在 32~38 圈里站桩(AOI 契约无迟滞;要改请动 aoi 距离 / 每怪半径并同步改本判据)`);
    eq(dist(b, wildlifeOf(sim, b.id)), 0, `★ ${b.id} 20 个慢帧一步没挪`);
  }

  /* 正对照:玩家走到离营地 20 格 ⇒ 全醒、会动。 */
  sim.setPlayerPos('p1', 130.5, 100.5);
  slow(sim, 3);
  for (const b of before) ok(sim.aoi.isActive(b.id), `正对照:玩家离营地 20 格 ⇒ ${b.id} 醒`);
  const ticks0 = sim.mobHost.totals.ticks;
  slow(sim, 10);
  ok(sim.mobHost.totals.ticks - ticks0 >= 3 * 10, `正对照:醒着的 3 只怪每 8Hz 块都被推进(10 个慢帧推进 ${sim.mobHost.totals.ticks - ticks0} 次)`);
});

type RoomDriver = { join: (o: { userId: string }) => unknown; step: (prev: unknown) => unknown; cloneState: () => unknown };

/** 主世界(512,mobs:true)里把玩家放到 (x,y) 预热 `seconds` 秒;与量面脚本、WS-FND-195 同一条装配路。 */
function overworldAt(x: number, y: number, seconds: number): WorldSim {
  const a = assemble({
    overworld: true, mobs: true, memory: true, db: null, archiveSink: null,
    rng: mulberry32(7), combatRng: mulberry32(8),
  });
  const sim = a.host as unknown as WorldSim;
  const rt = a.runtime as unknown as RoomDriver;
  rt.join({ userId: 'p1' });
  sim.setPlayerPos('p1', x, y);
  let prev: unknown = null;
  for (let i = 0; i < Math.round(32 * seconds); i += 1) { rt.step(prev); prev = rt.cloneState(); }
  return sim;
}

test('FND306-8 ★ 主世界:营地旁的怪按距离睡醒(32 内醒、32 外睡、登记坐标 = 活坐标);远离所有营地怪数 0 不出错', () => {
  const ow = overworld();
  const camps = [...planCamps(ow)];
  const campDists = (x: number, y: number): number[] => camps.map((c) => Math.hypot(c.x - x, c.y - y)).sort((p, q) => p - q);

  /* 营地旁:离镇心最近的营地,站在它最外圈的落脚格上(量面脚本同一选法)。 */
  const campA = [...camps].sort((p, q) =>
    Math.hypot(p.x - SPAWN_POINT.x, p.y - SPAWN_POINT.y) - Math.hypot(q.x - SPAWN_POINT.x, q.y - SPAWN_POINT.y))[0]!;
  let edge = campA.cells[0]!;
  let edgeD = -1;
  for (const cell of campA.cells) {
    const d = Math.hypot(cell[0] + 0.5 - campA.x, cell[1] + 0.5 - campA.y);
    if (d > edgeD) { edgeD = d; edge = cell; }
  }
  const P = { x: edge[0] + 0.5, y: edge[1] + 0.5 };
  const sim = overworldAt(P.x, P.y, 15);
  const ws = sim.listWildlife();
  const inside = ws.filter((w) => dist(w, P) <= 31.7);
  const outside = ws.filter((w) => dist(w, P) > 32.3);
  ok(inside.length > 0, `前置:营地旁 32 格内有怪(${inside.length} 只 / 共 ${ws.length} 只)`);
  ok(outside.length > 0, `前置:32 格外也有怪(${outside.length} 只)—— 营地 38 格开张,圈外的怪才是 G12 的受害者`);
  for (const w of inside) ok(sim.aoi.isActive(w.id), `★ ${w.id} 离玩家 ${dist(w, P).toFixed(1)} 格:醒着`);
  for (const w of outside) ok(!sim.aoi.isActive(w.id), `★ ${w.id} 离玩家 ${dist(w, P).toFixed(1)} 格(32 外):睡着`);
  for (const w of ws) {
    const drift = registeredDrift(sim, w.id);
    ok(drift < 0.25, `★ ${w.id} 登记坐标与活坐标差 ${drift.toFixed(3)} 格(须 < 0.25)`);
  }

  /* 远离所有营地:陆地格里「到最近营地距离」最大者(步长 4,量面脚本同一选法)。 */
  const N = ow.size;
  let far: { x: number; y: number; d: number } | null = null;
  for (let y = 4; y < N - 4; y += 4) {
    for (let x = 4; x < N - 4; x += 4) {
      if (ow.region[y * N + x] === REGION_SEA) continue;
      const d = campDists(x, y)[0]!;
      if (far === null || d > far.d) far = { x, y, d };
    }
  }
  ok(far !== null && far.d > CAMP_WAKE_DIST, `前置:找得到离所有营地 ${CAMP_WAKE_DIST} 格以上的陆地格(${far?.d.toFixed(1)})`);
  const lonely = overworldAt(far!.x + 0.5, far!.y + 0.5, 15);
  eq(lonely.listWildlife().length, 0, '★ 远离所有营地:怪数 0');
  eq(lonely.mobErrors, 0, '★ 远离所有营地:AI 零报错');
  eq(lonely.lastMobTicks.length, 0, '★ 远离所有营地:8Hz 块里没有任何怪被推进');
});

/* ═════════════════════ 5 池化 / 源码钉 ═════════════════════ */

test('FND306-9 ★ 过滤走池缓冲:稳态不新建元素对象、交给 AOI 的是同一个数组、只含真玩家', () => {
  const sim = world({ camps: [] });
  sim.addPlayer('p1', 20, 20);
  sim.addPlayer('p2', 22, 20);
  sim.addMob('mob_sheep#9009', 'MEADOW', 30.5, 20.5);
  sim.tick();                                   /* 预热:第一帧建池 */
  const warm = view(sim).syncPlayerObjectAllocs;

  const seen: (readonly { id: string }[])[] = [];
  const aoi = view(sim).aoi;
  const orig = aoi.setPlayers.bind(aoi);
  aoi.setPlayers = (p) => { seen.push(p); orig(p); };
  for (let i = 0; i < 5; i += 1) sim.tick();
  eq(seen.length, 5, '夹具:5 个快帧各调一次 aoi.setPlayers');
  eq(view(sim).syncPlayerObjectAllocs, warm, '★ 名册不变的 5 个快帧:一个新元素对象都没建(WS-FND-137 的稳态 0 分配)');
  ok(seen.every((a) => a === seen[0]), '★ 每帧交给 AOI 的是同一个池缓冲数组(不是每快帧 filter 出一个新数组)');
  eq(seen[4]!.map((p) => p.id).sort(), ['p1', 'p2'], '★ 交给 AOI 的只含真玩家(怪不在里面)');
});

test('FND306-10 ★ 源码钉:syncPlayers 不再把怪表整个交给 aoi.setPlayers;生产调用 moveMob 恰好两处(8Hz 同步 + 读档同步)', () => {
  const code = readCode('server/src/sim/world_sim.ts');
  const start = code.indexOf('private syncPlayers(): void {');
  ok(start > 0, '前置:找得到 syncPlayers');
  const end = code.indexOf('\n  }\n', start);
  ok(end > start, '前置:找得到 syncPlayers 末尾');
  const body = code.slice(start, end);
  eq([...body.matchAll(/this\.aoi\.setPlayers\(/g)].length, 1, 'syncPlayers 里恰好一处 aoi.setPlayers');
  ok(!/this\.aoi\.setPlayers\(\s*list\s*\)/.test(body),
    '★ 不许再把含怪的 list 直接交给 aoi.setPlayers(G12:怪是「自己的玩家」)');

  const moves = [...code.matchAll(/\baoi\.moveMob\(/g)].length;
  eq(moves, 2, `★ aoi.moveMob 的生产调用点恰好 2 处(8Hz 块 + 读档恢复);实测 ${moves}(增删都要回来同步本判据与 GAME-VISION G12)`);
});

process.exitCode = report('WS-FND-306') > 0 ? 1 : 0;

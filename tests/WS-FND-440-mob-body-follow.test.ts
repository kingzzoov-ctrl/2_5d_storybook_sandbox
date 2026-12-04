/**
 * WS-FND-440 · 怪的物理刚体跟着怪走(GAME-VISION G11,方案 ①)。
 *
 * 守的是「客户端看到的怪在哪(`listWildlife`),挡路 / 被挤 / 占格的刚体就在哪」。修前怪的刚体永远留在刷出点:
 * `rt.x / rt.y`(宿主运行时,`listWildlife` 读它)每个 8Hz 块都在动,`physics.bodies` 里的刚体一步不挪 ⇒
 * 玩家被一个看不见的东西顶开,原刷出点留着一个鬼影,营地补员的「同格占位」判的也是那个鬼影(FND220-7)。
 *
 * 方案 ① 的字面定义(G11 行没写清确切含义,这里钉死):
 *   · `rt` 仍是怪位置的权威,刚体是它的**跟随影子**:每个 8Hz 块里 `tickMobs` 之后,对本拍被推进的(= 醒着的)活怪,
 *     刚体与 `rt` 的 x / y 差超过 1e-6 就把刚体的 x / y 写成 `rt` 的,并给 `mobBodySyncs` 记一笔;
 *   · 只同步 x / y,不同步 z:`rt.z` 是跳 / 飞行高度,刚体 z > 0 且 vz = 0 会被积分当成腾空落下;
 *   · 睡着的怪不进 `tickMobs`,不同步(它不动,刚体本来就等于 `rt`);
 *   · 玩家把怪的刚体顶开不回写 `rt`:下一个 8Hz 块被拉回 `rt`(玩家看到的怪在哪,挡路的就在哪)。
 *
 * ⚠️ 实例号一律用 #9001 以上:无营地的世界里 `tickSpawn` 会随机刷怪,序号从 #1 起单调增,撞号会把被测怪替换掉
 *   (`probe_ghost_root.mts` 用 #1,读数因此与 G11 行对不上;306 套件头注释写过同一个坑)。
 *
 * 运行:`tsx tests/WS-FND-440-mob-body-follow.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { FAST_PER_SLOW, WorldSim } from '../server/src/sim/world_sim.ts';
import { createHost } from '../server/src/index.ts';
import { MemoryDb } from '../server/src/db/memory_db.ts';
import { createRoom, createUser, migrate, type DbLike } from '../server/src/db/repo.ts';

/* ═════════════════════ 夹具 ═════════════════════ */

const SIZE = 200;

/**
 * `camps: []` = 营地世界(`campList !== null`):不随机刷怪(夹具里没有串门的怪),但每个慢帧会跑 `despawnFarMobs`,
 * 离所有玩家超过 `WorldSim.DESPAWN_DISTANCE`(80)格的怪被撤场。所以「睡着的怪」要放在 32~80 格之间,
 * 放到 130 格外会被撤没(第一版 FND440-2 就是这样红在「宿主里有这只怪」,不是行为红)。
 */
function world(extra: Record<string, unknown> = {}): WorldSim {
  return new WorldSim({
    sizeCells: SIZE, townCenter: { x: 10, y: 10 }, seed: 7, rng: mulberry32(7), combatRng: mulberry32(8), ...extra,
  });
}

function slow(sim: WorldSim, n: number): void {
  for (let i = 0; i < n * FAST_PER_SLOW; i += 1) sim.tick();
}

type Pos = { x: number; y: number };

function dist(a: Pos, b: Pos): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function bodyOf(sim: WorldSim, id: string): { x: number; y: number } {
  const b = sim.physics.bodies.get(id);
  if (b === undefined) throw new Error(`夹具:physics.bodies 里没有 ${id}`);
  return b;
}

function wildOf(sim: WorldSim, id: string): Pos {
  const w = sim.listWildlife().find((m) => m.id === id);
  if (w === undefined) throw new Error(`夹具:listWildlife 里没有 ${id}`);
  return { x: w.x, y: w.y };
}

/** 刚体与 `listWildlife` 报的位置差多远(格)。 */
function gap(sim: WorldSim, id: string): number {
  return dist(bodyOf(sim, id), wildOf(sim, id));
}

/** `mobBodySyncs`:刚体被真的搬动过几次(修前没有这个读数 ⇒ 0)。 */
function syncs(sim: WorldSim): number {
  return (sim as unknown as { mobBodySyncs?: number }).mobBodySyncs ?? 0;
}

/* ═════════════════════ 1 刚体跟着怪走 ═════════════════════ */

test('FND440-1 ★ 闲逛的怪:每个快帧末刚体 = listWildlife 报的位置,怪站的那一格里有它的刚体', () => {
  const ID = 'mob_sheep#9001';
  const SPAWN = { x: 150.5, y: 100.5 };
  const sim = world({ camps: [] });
  sim.addPlayer('p1', 140, 100);
  sim.addMob(ID, 'MEADOW', SPAWN.x, SPAWN.y);

  let maxGap = 0;
  let maxFromSpawn = 0;
  let bodyMoves = 0;
  let last: Pos = { ...SPAWN };
  for (let i = 0; i < 120 * FAST_PER_SLOW; i += 1) {
    sim.tick();
    maxGap = Math.max(maxGap, gap(sim, ID));
    maxFromSpawn = Math.max(maxFromSpawn, dist(wildOf(sim, ID), SPAWN));
    const b = bodyOf(sim, ID);
    if (dist(b, last) > 1e-9) { bodyMoves += 1; last = { x: b.x, y: b.y }; }
  }
  ok(maxFromSpawn > 1.0, `前置:怪真的走开了刷出点(最远 ${maxFromSpawn.toFixed(2)} 格)`);
  ok(maxGap < 1e-6, `★ 120 个慢帧、逐快帧:刚体与看得见的位置最大相距 ${maxGap.toFixed(4)} 格(须 < 1e-6;修前 ≈ 怪离刷出点的距离)`);
  ok(bodyMoves > 0, `★ 刚体真的动过(${bodyMoves} 次;修前 0 次)`);

  const w = wildOf(sim, ID);
  const here = sim.physics.occupantsAt(Math.floor(w.x), Math.floor(w.y));
  ok(here.includes(ID), `★ 怪现在站的格 (${Math.floor(w.x)},${Math.floor(w.y)}) 里有它的刚体(实际 ${JSON.stringify(here)})`);
  const home = sim.physics.occupantsAt(Math.floor(SPAWN.x), Math.floor(SPAWN.y));
  if (Math.floor(w.x) !== Math.floor(SPAWN.x) || Math.floor(w.y) !== Math.floor(SPAWN.y)) {
    ok(!home.includes(ID), `★ 怪已不在刷出点那一格,刷出点格里不再有它的刚体(实际 ${JSON.stringify(home)})`);
  }
});

/* ═════════════════════ 2 睡着的怪不同步 ═════════════════════ */

test('FND440-2 睡着的怪不同步:玩家在 60 格外、怪的活坐标被直接改写,刚体仍留在原处(只同步醒着的)', () => {
  const ID = 'mob_sheep#9002';
  const sim = world({ camps: [] });
  sim.addPlayer('p1', 20, 20);
  sim.addMob(ID, 'MEADOW', 80.5, 20.5);
  slow(sim, 4);
  ok(!sim.aoi.isActive(ID), '前置:玩家离怪 60 格(> 唤醒半径 32、< 离场距离 80),怪睡着且没被撤场');

  /* 夹具:睡着的怪自己不会动,所以直接改写它的活坐标,制造「活坐标 ≠ 刚体」,
     才能区分「只同步醒着的」与「连睡着的也同步」。 */
  const rt = sim.mobHost.runtimeOf(ID);
  ok(rt !== null, '前置:宿主里有这只怪');
  rt!.x += 5;
  const s0 = syncs(sim);
  slow(sim, 10);
  ok(!sim.aoi.isActive(ID), '前置:又过 10 个慢帧怪仍睡着');
  eq(bodyOf(sim, ID).x, 80.5, '★ 睡着的怪刚体一步不挪(不同步睡着的;活坐标已被改写 +5,刚体仍在 80.5)');
  eq(syncs(sim) - s0, 0, '★ 睡着的怪不记同步');
});

/* ═════════════════════ 3 挡路:鬼影没了,实体到位 ═════════════════════ */

test('FND440-3 ★ 挡路:怪走远后原刷出点不再顶开玩家;玩家贴着怪现在的位置才被顶开', () => {
  const ID = 'mob_sheep#9003';
  const SPAWN = { x: 150.5, y: 100.5 };
  const sim = world({ camps: [] });
  sim.addPlayer('p1', 140, 100);
  sim.addMob(ID, 'MEADOW', SPAWN.x, SPAWN.y);
  let far = 0;
  for (let s = 0; s < 400 && far < 2.5; s += 1) { slow(sim, 1); far = dist(wildOf(sim, ID), SPAWN); }
  ok(far >= 2.5, `前置:怪离刷出点 ≥ 2.5 格(${far.toFixed(2)})`);

  const push = (at: Pos): number => {
    sim.setPlayerPos('p1', at.x + 0.1, at.y);
    const p0 = bodyOf(sim, 'p1');
    const x0 = p0.x; const y0 = p0.y;
    sim.tick();
    const p1 = bodyOf(sim, 'p1');
    return Math.hypot(p1.x - x0, p1.y - y0);
  };

  const atHome = push(SPAWN);
  ok(atHome < 0.05, `★ 玩家贴着老刷出点 0.1 格走一帧:被顶开 ${atHome.toFixed(2)} 格(须 < 0.05;修前 0.30,顶开他的是看不见的鬼影)`);
  const atMob = push(wildOf(sim, ID));
  ok(atMob > 0.25, `★ 玩家贴着怪现在的位置 0.1 格走一帧:被顶开 ${atMob.toFixed(2)} 格(须 > 0.25;修前 0,怪是空气)`);
});

/* ═════════════════════ 4 只在位置变了时同步 ═════════════════════ */

test('FND440-4 ★ 只在位置变了时同步、只同步醒着的:同步次数 = 报告位置变了的次数(睡着的 0 次)', () => {
  const AWAKE = 'mob_sheep#9004';
  const ASLEEP = 'mob_sheep#9005';
  const sim = world({ camps: [] });
  sim.addPlayer('p1', 140, 100);
  sim.addMob(AWAKE, 'MEADOW', 150.5, 100.5);
  sim.addMob(ASLEEP, 'MEADOW', 140.5, 160.5);   /* 离玩家 60 格:> 唤醒半径 32、< 离场距离 80 */

  const prev = new Map<string, Pos>();
  for (const w of sim.listWildlife()) prev.set(w.id, { x: w.x, y: w.y });
  let changes = 0;
  let asleepChanges = 0;
  for (let i = 0; i < 80 * FAST_PER_SLOW; i += 1) {
    sim.tick();
    for (const w of sim.listWildlife()) {
      const p = prev.get(w.id);
      if (p !== undefined && (Math.abs(w.x - p.x) > 1e-6 || Math.abs(w.y - p.y) > 1e-6)) {
        changes += 1;
        if (w.id === ASLEEP) asleepChanges += 1;
      }
      prev.set(w.id, { x: w.x, y: w.y });
    }
  }
  ok(!sim.aoi.isActive(ASLEEP), '前置:远处那只睡着');
  eq(asleepChanges, 0, '前置:睡着的那只报告位置一次没变');
  ok(changes > 5, `前置:醒着的怪报告位置变过 ${changes} 次`);
  eq(syncs(sim), changes, `★ 刚体被搬动 ${syncs(sim)} 次 = 报告位置变了 ${changes} 次(多 = 位置没变也搬 / 搬了睡着的;少 = 变了没跟)`);
  eq(gap(sim, AWAKE), 0, '★ 收尾时醒着那只刚体 = 报告位置');
});

/* ═════════════════════ 5 读档恢复:睡着的怪也要跟上 ═════════════════════ */

test('FND440-5 ★ 读档恢复:怪的活坐标被恢复到 (100,40),刚体紧接着就在 (100,40)(睡着的怪等不到 8Hz 块,只能靠恢复时同步)', () => {
  const ROOM = 'room_p440';
  const OWNER = 'u_owner';
  const SEED = 20261221;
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
  /* 恢复坐标刻意不对称(x ≠ y):对称坐标下把 x / y 写反也看不出来(与 FND306-6 同一条纪律)。 */
  if (rtA !== null) { rtA.x = 100; rtA.y = 40; }
  a.saveToDb(db as DbLike, ROOM, T0 + 1);

  const b = host();
  eq(b.addMob(ID, 'MEADOW', 4, 4), 'CREATED', '夹具:新 host 先造同一只怪(刚体在刷出点 4,4)');
  eq(bodyOf(b, ID).x, 4, '夹具:恢复前刚体在 4');
  eq(b.restoreRoomRuntimeFromDb(db as DbLike, ROOM).mobs, 1, '夹具:读回一只怪的位置');
  eq(b.mobHost.runtimeOf(ID)?.x, 100, '夹具:活坐标 x 已恢复到 100');
  eq(b.mobHost.runtimeOf(ID)?.y, 40, '夹具:活坐标 y 已恢复到 40');
  eq(bodyOf(b, ID).x, 100, '★ 紧接读档(一帧没跑):刚体 x 已跟到 100(修前停在刷出点 4)');
  eq(bodyOf(b, ID).y, 40, '★ 紧接读档(一帧没跑):刚体 y 已跟到 40(修前停在刷出点 4)');
  eq(gap(b, ID), 0, '★ 紧接读档:刚体 = 报告位置');
  ok(b.physics.occupantsAt(100, 40).includes(ID), '★ 恢复后怪站的那一格 (100,40) 里有它的刚体');
  ok(!b.physics.occupantsAt(4, 4).includes(ID), '★ 刷出点那一格 (4,4) 里不再有它的刚体');
});

/* ═════════════════════ 6 飞行 / 跳跃的怪:只同步 x / y,不同步 z ═════════════════════ */

test('FND440-6 ★ 飞行怪(浮空云魔鬼鱼 rt.z 在 3.5~4.5 间起伏):刚体 x / y 跟着走,z / vz 恒 0(同步 z 会让刚体在物理里坠落)', () => {
  const ID = 'mob_sky_manta#9007';
  const sim = world({ camps: [] });
  sim.addPlayer('p1', 70, 100);
  sim.addMob(ID, 'MEADOW', 80.5, 100.5);
  let maxRtZ = 0;
  let maxBodyZ = 0;
  let maxBodyVz = 0;
  let maxGap = 0;
  let moved = 0;
  let last: Pos = { x: 80.5, y: 100.5 };
  for (let i = 0; i < 40 * FAST_PER_SLOW; i += 1) {
    sim.tick();
    const rt = sim.mobHost.runtimeOf(ID);
    const b = sim.physics.bodies.get(ID);
    if (rt === null || b === undefined) throw new Error('夹具:蝠鲼或它的刚体没了');
    maxRtZ = Math.max(maxRtZ, rt.z);
    maxBodyZ = Math.max(maxBodyZ, Math.abs(b.z));
    maxBodyVz = Math.max(maxBodyVz, Math.abs(b.vz));
    maxGap = Math.max(maxGap, gap(sim, ID));
    if (dist(b, last) > 1e-9) { moved += 1; last = { x: b.x, y: b.y }; }
  }
  ok(maxRtZ > 3, `前置:蝠鲼在飞(rt.z 最高 ${maxRtZ.toFixed(2)})`);
  ok(moved > 0, `前置:蝠鲼的刚体 x / y 动过(${moved} 次)`);
  ok(maxGap < 1e-6, `★ 刚体 x / y 与报告位置最大相距 ${maxGap.toFixed(6)} 格`);
  eq(maxBodyZ, 0, '★ 刚体 z 恒 0(不同步 rt.z:刚体 z > 0 且 vz = 0 会被积分当成腾空落下)');
  eq(maxBodyVz, 0, '★ 刚体 vz 恒 0');
});

/* ═════════════════════ 7 多只怪各跟各的 ═════════════════════ */

test('FND440-7 ★ 两只醒着的怪各跟各的:每只的刚体都 = 它自己报告的位置(不是只同步第一只 / 最后一只)', () => {
  const A = 'mob_sheep#9008';
  const B = 'mob_sheep#9009';
  const SA = { x: 150.5, y: 100.5 };
  const SB = { x: 144.5, y: 106.5 };
  const sim = world({ camps: [] });
  sim.addPlayer('p1', 140, 103);
  sim.addMob(A, 'MEADOW', SA.x, SA.y);
  sim.addMob(B, 'MEADOW', SB.x, SB.y);
  let maxGapA = 0;
  let maxGapB = 0;
  for (let i = 0; i < 60 * FAST_PER_SLOW; i += 1) {
    sim.tick();
    maxGapA = Math.max(maxGapA, gap(sim, A));
    maxGapB = Math.max(maxGapB, gap(sim, B));
  }
  ok(sim.aoi.isActive(A) && sim.aoi.isActive(B), '前置:两只都醒着(玩家就在旁边)');
  ok(dist(wildOf(sim, A), SA) > 0.5, `前置:${A} 真的走开了刷出点(${dist(wildOf(sim, A), SA).toFixed(2)} 格)`);
  ok(dist(wildOf(sim, B), SB) > 0.5, `前置:${B} 真的走开了刷出点(${dist(wildOf(sim, B), SB).toFixed(2)} 格)`);
  ok(maxGapA < 1e-6, `★ ${A}:60 个慢帧、逐快帧刚体与报告位置最大相距 ${maxGapA.toFixed(4)} 格(须 < 1e-6)`);
  ok(maxGapB < 1e-6, `★ ${B}:60 个慢帧、逐快帧刚体与报告位置最大相距 ${maxGapB.toFixed(4)} 格(须 < 1e-6)`);
});

/* ═════════════════════ 8 只有一个轴变了:两个轴都要跟 ═════════════════════ */

test('FND440-8 ★ 读档恢复只改一个轴:只改 y(x 不变)与只改 x(y 不变),刚体两个轴都跟上(不是「x 变了才跟」或「y 变了才跟」)', () => {
  const ROOM = 'room_p440b';
  const OWNER = 'u_owner';
  const SEED = 20261222;
  const T0 = 1_700_000_000_000;
  const YONLY = 'mob_boar#9010';
  const XONLY = 'mob_boar#9011';

  const db = new MemoryDb();
  migrate(db, T0);
  createUser(db, { id: OWNER, displayName: 'owner', nowMs: T0 });
  createRoom(db, { id: ROOM, ownerId: OWNER, worldSeed: SEED, nowMs: T0 });
  const host = (): WorldSim => createHost({ roomId: ROOM, worldSeed: SEED, sizeCells: SIZE } as never, db as DbLike) as unknown as WorldSim;

  const a = host();
  eq(a.addMob(YONLY, 'MEADOW', 4, 4), 'CREATED', '夹具:只改 y 的那只');
  eq(a.addMob(XONLY, 'MEADOW', 8, 8), 'CREATED', '夹具:只改 x 的那只');
  const rtY = a.mobHost.runtimeOf(YONLY);
  const rtX = a.mobHost.runtimeOf(XONLY);
  ok(rtY !== null && rtX !== null, '夹具:两只的运行时都在');
  if (rtY !== null) rtY.y = 40;   /* x 仍是 4 */
  if (rtX !== null) rtX.x = 60;   /* y 仍是 8 */
  a.saveToDb(db as DbLike, ROOM, T0 + 1);

  const b = host();
  eq(b.addMob(YONLY, 'MEADOW', 4, 4), 'CREATED', '夹具:新 host 先造同一只(刚体在 4,4)');
  eq(b.addMob(XONLY, 'MEADOW', 8, 8), 'CREATED', '夹具:新 host 先造同一只(刚体在 8,8)');
  eq(b.restoreRoomRuntimeFromDb(db as DbLike, ROOM).mobs, 2, '夹具:读回两只怪的位置');
  eq(b.mobHost.runtimeOf(YONLY)?.x, 4, '夹具:只改 y 的那只,活坐标 x 仍是 4');
  eq(b.mobHost.runtimeOf(YONLY)?.y, 40, '夹具:只改 y 的那只,活坐标 y 已恢复到 40');
  eq(b.mobHost.runtimeOf(XONLY)?.x, 60, '夹具:只改 x 的那只,活坐标 x 已恢复到 60');
  eq(b.mobHost.runtimeOf(XONLY)?.y, 8, '夹具:只改 x 的那只,活坐标 y 仍是 8');
  eq(bodyOf(b, YONLY).x, 4, '★ 只改 y 的那只:刚体 x 仍是 4');
  eq(bodyOf(b, YONLY).y, 40, '★ 只改 y 的那只:刚体 y 已跟到 40(只比较 x 的实现会停在 4)');
  eq(bodyOf(b, XONLY).x, 60, '★ 只改 x 的那只:刚体 x 已跟到 60(只比较 y 的实现会停在 8)');
  eq(bodyOf(b, XONLY).y, 8, '★ 只改 x 的那只:刚体 y 仍是 8');
  eq(gap(b, YONLY), 0, '★ 只改 y 的那只:刚体 = 报告位置');
  eq(gap(b, XONLY), 0, '★ 只改 x 的那只:刚体 = 报告位置');
});

process.exitCode = report('WS-FND-440') > 0 ? 1 : 0;

/**
 * WS-FND-229 · 自然资源再生队列(`WorldSim.regrowQueue`)与房间识别脏标记。
 *
 * 为什么要守:居民开始采集后,地形写入会从「每分钟几次」涨到「每秒约 1.7 次」,
 * 此前躺在低频下的四个缺陷会被放大成可感知的卡顿与错状态:
 *
 * ```text
 * P0 setCell 只要改了 obj/floor 就置 roomsDirty ⇒ 每次砍树/长树都让慢帧整图重扫房间(实测约 554 ms)
 * P1 读档只恢复帧号、存档不带队列 ⇒ 存档时「已采未长回」的格重启后永久为空
 * P1 重置只把帧号归零、队列留着 ⇒ 空世界里到期帧一到凭空长出树
 * P2 「占着」的条目 push 到队尾 ⇒ 破坏「按到期升序」,队头被后到期的挡住;同一格可有两条
 * ```
 *
 * ## P0 的证据链(为什么「自然资源格变化」可以不重扫,而 109 不行)
 *
 * 房间识别的输出(`lastRoomScan` / `lastRoomCells`)只由四样东西决定:
 * 泛洪(只认 `isBarrier`:351..371 与 357,见 `build/autotile.ts#isBarrier`)、面积/长宽比/填充率、
 * 门数、配方命中(只读 `ROOM_RECIPES` 里出现过的物品 id)。自然资源 id 101..130 不是围合件、
 * 不改格集合,**唯一**会碰到识别结果的是配方里出现的那一个:`SAKURA_ONSEN.optional` 含 109(白玉温泉石)。
 * ⇒ 判据:101..130 中除 109 外的格变化不重扫;109、墙、任何 obj 值在中性集之外的变化必须重扫。
 *
 * ## 期望值从哪来
 *
 * - 帧数全是手算:再生 20 秒 × 32 Hz = 640 帧,「占着」重试 10 秒 = 320 帧,慢帧每 16 帧一次
 *   (`tickRegrow` 只在慢帧跑);
 * - 房间分数手算:`SAKURA_ONSEN` 必需件 526 命中 100 + 面积 36 在甜点区 9..64 得 5
 *   + 门数 ≤ 2 且闭合得 3 = 108;室内再放一个 109(可选件)+5 = 113;
 * - 按格去重时**新条目顶替旧条目**(到期点 = 最近一次清空 + 再生延迟):玩家最近一次把这格清空,
 *   才是「再等 regrowSec」的起点;留下旧条目会让「放回去又拆」的格子被旧到期点提前长出来
 *   (判据 FND229-3 钉住)。生产的再生延迟 120 秒远大于「占着」重试的 10 秒,新到期点恒不早于
 *   旧到期点,所以「顶替」与「取较晚」等价;延迟短于重试时,「顶替」才是对的(FND229-11 钉住);
 * - 差分判据 FND229-12 的参考模型是本文件里独立手写的(每格一个到期点 + 慢帧逐格处理),
 *   不读被测实现的任何内部结构。
 *
 * 运行:`node tests/WS-FND-229-regrow-queue.test.ts`
 */
import { test, ok, eq, report, mulberry32 } from '../shared/testing/harness.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import { Chunk, idx } from '../server/src/world/chunk.ts';
import { packTile } from '../shared/types/tile.ts';
import { isRoomNeutralObj } from '../server/src/build/rooms.ts';
import { MemoryDb } from '../server/src/db/memory_db.ts';
import { migrate, createUser, createRoom } from '../server/src/db/repo.ts';
import { decodeWorldArchive, encodeWorldArchive, planRestore } from '../server/src/world/archive.ts';

/* ═══════════════════════ 0. 夹具(全是手写常量)═══════════════════════ */

const SIZE = 32;
const ROOM = 'room_p229';
const SEED = 7;
const T0 = 1_700_000_000_000;

/**
 * 世界「原本」的自然资源:树 101 / 草 118 各几格,外加一格非自然的原生物(351 墙)。
 * (18,5) 在块 (1,0)、(3,20) 在块 (0,1),与其余格不在同一个 16×16 块里(跨块排序 / 逐块扫描用)。
 */
const NATIVE: Readonly<Record<string, number>> = {
  '10,10': 101, '11,10': 101, '12,10': 101, '13,10': 118, '10,11': 101, '20,20': 351,
  '18,5': 101, '3,20': 118,
};
const native = (x: number, y: number): number => NATIVE[`${x},${y}`] ?? 0;

/** 所有「自然资源」原生格(差分判据在这些格上随机采 / 放)。 */
const NATURAL_CELLS: [number, number][] = [
  [10, 10], [11, 10], [12, 10], [13, 10], [10, 11], [18, 5], [3, 20],
];

function mkSim(extra: { roomId?: string; seed?: number; regrowSec?: number } = {}): WorldSim {
  const sim = new WorldSim({
    sizeCells: SIZE, mobs: false, wiring: false, regrowSec: 20, nativeObjAt: native, ...extra,
  });
  for (const k of Object.keys(NATIVE)) {
    const [x, y] = k.split(',').map(Number);
    sim.setCell(x, y, { obj: NATIVE[k] });
  }
  return sim;
}

/** 队列读数:`[x, y, obj, due]`(顺序 = 队列顺序)。 */
function rows(sim: WorldSim): number[][] {
  return sim.regrowPending.map((e) => [e.x, e.y, e.obj, e.due]);
}

function freshDb(): MemoryDb {
  const db = new MemoryDb();
  migrate(db, T0);
  createUser(db, { id: 'u_owner', displayName: 'owner', nowMs: T0 });
  createRoom(db, { id: ROOM, ownerId: 'u_owner', worldSeed: SEED, nowMs: T0 });
  return db;
}

/* ═══════════════════════ 1. 再生队列 ═══════════════════════ */

test('FND229-1 基线:采走 ⇒ 入队(到期 = 现在 + 640 帧)⇒ 到期长回;玩家自己放的方块拆了不入队', () => {
  const sim = mkSim();
  eq(sim.breakBlock(11, 10).ok, true, '采走一棵树');
  eq(rows(sim), [[11, 10, 101, 640]], '到期点 = 0 + 20 秒 × 32 Hz');
  sim.advance(624);
  eq(sim.blockAt(11, 10), 0, '帧 624:还没到期');
  sim.advance(16);
  eq(sim.blockAt(11, 10), 101, '帧 640(慢帧):长回来');
  eq([sim.regrownCount, rows(sim)], [1, []], '计数 1,队列空');
  /* 负对照:玩家自己放的(原生为 0 的格)拆掉不该入队。 */
  eq(sim.placeBlock(14, 14, 351).ok, true, '玩家放一块墙');
  eq(sim.breakBlock(14, 14).ok, true, '玩家拆掉它');
  eq(rows(sim), [], '★ 非原生格不入队');
});

test('FND229-2 ★ 「占着」的条目按新到期点有序重排:不堵队头,也不被后到期的拖慢', () => {
  const sim = mkSim();
  sim.breakBlock(10, 10); /* 帧 0 ⇒ 到期 640 */
  sim.addPlayer('p1', 10.5, 10.5); /* 人站在那一格 */
  sim.advance(360);
  sim.breakBlock(11, 10); /* 帧 360 ⇒ 到期 1000 */
  sim.advance(280); /* 帧 640:(10,10) 到期,被人占着 ⇒ 重试 640 + 320 = 960 */
  eq(sim.blockAt(10, 10), 0, '帧 640:被占着,没长');
  eq(rows(sim), [[10, 10, 101, 960], [11, 10, 101, 1000]], '★ 重试条目按 960 排在 1000 之前(升序)');
  sim.setPlayerPos('p1', 30.5, 30.5); /* 人走开 */
  sim.advance(320); /* 帧 960(慢帧) */
  eq(sim.blockAt(10, 10), 101, '★ 帧 960:该长回的格准点长回(旧实现被队尾的 1000 挡到 1008)');
  eq(sim.blockAt(11, 10), 0, '帧 960:(11,10) 还没到期');
  sim.advance(48); /* 帧 1008(慢帧) */
  eq(sim.blockAt(11, 10), 101, '帧 1008:(11,10) 长回');
  eq([sim.regrownCount, rows(sim)], [2, []], '两件、队列空');
});

test('FND229-3 ★ 同一格只留一条:放回同 id 方块再拆,新条目顶替旧条目(不被旧到期点提前长出)', () => {
  const sim = mkSim();
  sim.breakBlock(10, 10); /* 帧 0 ⇒ 到期 640 */
  eq(sim.placeBlock(10, 10, 101).ok, true, '玩家把同 id 方块放回去');
  sim.advance(100);
  eq(sim.breakBlock(10, 10).ok, true, '帧 100 再拆 ⇒ 新到期 740');
  eq(rows(sim), [[10, 10, 101, 740]], '★ 只有一条,到期 = 最近一次清空 + 640 = 740');
  sim.advance(620); /* 帧 720(慢帧) */
  eq(sim.blockAt(10, 10), 0, '★ 帧 720:不被旧的 640 条目提前长出');
  sim.advance(32); /* 帧 752(第一个 ≥ 740 的慢帧) */
  eq(sim.blockAt(10, 10), 101, '帧 752:长回');
  eq([sim.regrownCount, rows(sim)], [1, []], '只长一次、队列空');
});

test('FND229-4 ★ 同一慢帧到期的全部出队;同 x 不同 y / 同 y 不同 x / 对称格都是不同的格;同到期点保持入队先后', () => {
  const sim = mkSim();
  for (const [x, y] of [[11, 10], [10, 11], [12, 10], [10, 10], [18, 5]]) sim.breakBlock(x, y);
  eq(rows(sim), [[11, 10, 101, 640], [10, 11, 101, 640], [12, 10, 101, 640], [10, 10, 101, 640], [18, 5, 101, 640]],
    '五条都在,同到期点按入队先后((10,10)/(10,11) 同 x、(11,10)/(12,10) 同 y、(11,10)/(10,11) 对称,都不互相去重)');
  sim.advance(640);
  eq([sim.blockAt(11, 10), sim.blockAt(10, 11), sim.blockAt(12, 10), sim.blockAt(10, 10), sim.blockAt(18, 5)],
    [101, 101, 101, 101, 101], '★ 帧 640 一次出队五条(不是每个慢帧只出一条)');
  eq([sim.regrownCount, rows(sim)], [5, []], '计数 5、队列空');
});

/* ═══════════════════════ 2. 读档 / 归档回滚 / 重置 ═══════════════════════ */

test('FND229-5 ★ 读档重建队列:已采未长回的原生格重新入队(到期 = 读档帧 + 640),其余不入', () => {
  const db = freshDb();
  const a = mkSim({ roomId: ROOM, seed: SEED });
  a.advance(100);
  a.breakBlock(11, 10); /* 已采未长回 */
  a.breakBlock(13, 10); /* 草(118)同理 */
  a.breakBlock(18, 5); /* 块 (1,0) */
  a.breakBlock(3, 20); /* 块 (0,1) */
  a.breakBlock(12, 10); /* 采走后玩家在原地放了一块墙 ⇒ 格上有物件,不入队 */
  a.placeBlock(12, 10, 351);
  a.setCell(20, 20, { obj: 0 }); /* 非自然的原生物被别的手段抹掉:不是「采集」,不入队 */
  eq(a.saveToDb(db, ROOM, T0 + 1).chunksSaved > 0, true, '存档写了地形块');

  const b = mkSim({ roomId: ROOM, seed: SEED });
  const r = b.restoreWorldFromDb(db, ROOM);
  eq([r.applied, r.frame], [true, 100], '读档成功,帧号恢复为 100');
  eq(rows(b), [[18, 5, 101, 740], [11, 10, 101, 740], [13, 10, 118, 740], [3, 20, 118, 740]],
    '★ 重建:只有四格空着的自然原生格(跨三个块),到期 = 100 + 640(从现在起算);按 (y,x) 排,与块的加载顺序无关');
  b.advance(636); /* 帧 736(慢帧) */
  eq([b.blockAt(11, 10), b.blockAt(13, 10), b.blockAt(18, 5), b.blockAt(3, 20)], [0, 0, 0, 0], '帧 736 还没到期');
  b.advance(16); /* 帧 752 */
  eq([b.blockAt(11, 10), b.blockAt(13, 10), b.blockAt(18, 5), b.blockAt(3, 20), b.blockAt(12, 10), b.blockAt(20, 20)],
    [101, 118, 101, 118, 351, 0],
    '★ 帧 752:四格长回;玩家的墙还在;被抹掉的非自然原生物不会凭空长回');
  eq([b.regrownCount, rows(b)], [4, []], '计数 4、队列空');
});

function chunkBlob(cx: number, cy: number, cells: [number, number, number][]): Uint8Array {
  const c = new Chunk(cx, cy);
  for (const [lx, ly, obj] of cells) {
    c.cells[idx(lx, ly)] = packTile({ elev: 0, base: 0, floor: 0, wire: 0, obj, meta: 0 });
  }
  return c.serializeSnapshot();
}

test('FND229-6 ★ 归档回滚(applyRestore)同样重建队列(到期 = 归档帧 7 + 640 = 647)', () => {
  const bytes = encodeWorldArchive({
    world: { roomId: ROOM, seed: 4242, sizeCells: SIZE, biome: 'MEADOW', frame: 7, hourOfDay: 6.25 },
    players: [],
    mobs: [],
    ground: [],
    chunks: [
      /* (11,10) 与 (13,10) 在归档里是空的 ⇒ 已采未长回;其余自然原生格在场。 */
      { cx: 0, cy: 0, bytes: chunkBlob(0, 0, [[10, 10, 101], [12, 10, 101], [10, 11, 101]]) },
      /* (20,20) 原生 351 不在:非自然 ⇒ 不入队。 */
      { cx: 1, cy: 1, bytes: chunkBlob(1, 1, []) },
      /* 块 (1,0):(18,5) 在归档里是空的 ⇒ 入队(排在最前,按 (y,x));块 (0,1) 不在归档里 ⇒ (3,20) 不扫。 */
      { cx: 1, cy: 0, bytes: chunkBlob(1, 0, []) },
    ],
  });
  const sim = mkSim();
  sim.breakBlock(10, 10); /* 回滚前队列里有一条旧世界的条目:回滚必须换代 */
  const r = sim.applyRestore(planRestore(decodeWorldArchive(bytes), null));
  eq(r.ok, true, `回滚成功:${r.reason ?? ''}`);
  eq(sim.frame, 7, '帧号回到归档帧');
  eq(rows(sim), [[18, 5, 101, 647], [11, 10, 101, 647], [13, 10, 118, 647]],
    '★ 队列 = 归档里空着的自然原生格(旧世界的 (10,10) 条目已被换掉;不在归档里的块 (0,1) 不扫)');
});

test('FND229-7 ★ 重置清空队列:空世界里不会凭空长树;regrownCount 是累计读数不随世代清零', () => {
  const sim = mkSim();
  sim.breakBlock(11, 10);
  sim.breakBlock(10, 11);
  sim.advance(640);
  eq(sim.regrownCount, 2, '重置前已长回两件');
  sim.breakBlock(12, 10);
  sim.breakBlock(13, 10); /* 帧 640 ⇒ 到期 1280 */
  eq(rows(sim), [[12, 10, 101, 1280], [13, 10, 118, 1280]], '重置前队列里有两条');
  const res = sim.resetWorld({ seed: 99, nowMs: T0 });
  eq(res.applied, true, '重置成功');
  eq([sim.frame, rows(sim)], [0, []], '★ 帧号归零,队列清空');
  sim.advance(1300);
  eq([sim.blockAt(12, 10), sim.blockAt(13, 10)], [0, 0], '★ 到期帧过了,新世界里仍是空的(没有凭空长树)');
  eq(sim.regrownCount, 2, 'regrownCount 保持累计值(与 soloRespawns 同类读数)');
});

/* ═══════════════════════ 3. 房间识别脏标记 ═══════════════════════ */

/** 8×8 的封闭小屋(外圈 351,内部 6×6 = 36 格),(6,6) 放 526 ⇒ 识别为绯樱露天温泉馆。 */
function roomSim(): WorldSim {
  const sim = new WorldSim({ sizeCells: SIZE, mobs: false, wiring: false });
  for (let y = 3; y <= 10; y += 1) {
    for (let x = 3; x <= 10; x += 1) {
      const edge = x === 3 || y === 3 || x === 10 || y === 10;
      sim.setCell(x, y, { obj: edge ? 351 : 0 });
    }
  }
  sim.setCell(6, 6, { obj: 526 });
  return sim;
}

/** 做一次改动,返回它触发了几次房间重扫(取 `rooms()` 前后 `roomScanCount` 之差)。 */
function rescans(sim: WorldSim, change: () => void): number {
  const before = sim.roomScanCount;
  change();
  sim.rooms();
  return sim.roomScanCount - before;
}

const summary = (sim: WorldSim): [string | null, number][] => sim.rooms().map((r) => [r.key, r.score]);

test('FND229-8 ★ 自然资源格的变化不重扫房间(含边界 130/131/100、elev、floor、新块)', () => {
  const sim = roomSim();
  eq(summary(sim), [['SAKURA_ONSEN', 108]], '基线:识别出一间 108 分的温泉馆');
  eq(sim.roomScanCount, 1, '首扫一次');

  eq(rescans(sim, () => sim.setCell(5, 5, { obj: 101 })), 0, '室内长一棵树');
  eq(rescans(sim, () => sim.setCell(5, 5, { obj: 0 })), 0, '室内砍树');
  eq(rescans(sim, () => sim.setCell(12, 12, { obj: 118 })), 0, '室外(已有块里)长草');
  eq(rescans(sim, () => sim.setCell(12, 12, { obj: 101 })), 0, '室外草换成树(中性 → 中性)');
  eq(rescans(sim, () => sim.setCell(7, 7, { obj: 130 })), 0, '边界:130 是中性集上沿');
  eq(rescans(sim, () => sim.setCell(7, 7, { obj: 0 })), 0, '130 → 空');
  eq(rescans(sim, () => sim.setCell(5, 5, { elev: 2 })), 0, 'elev 本来就不影响房间');
  eq(summary(sim), [['SAKURA_ONSEN', 108]], '以上全部改完,识别结果不变');

  eq(rescans(sim, () => sim.setCell(7, 7, { obj: 131 })), 1, '边界:131 在中性集之外 ⇒ 重扫');
  eq(rescans(sim, () => sim.setCell(7, 7, { obj: 0 })), 1, '131 → 空:旧值不中性 ⇒ 重扫');
  eq(rescans(sim, () => sim.setCell(7, 7, { obj: 100 })), 1, '边界:100 在中性集之外 ⇒ 重扫');
  eq(rescans(sim, () => sim.setCell(7, 7, { obj: 0 })), 1, '100 → 空 ⇒ 重扫');
  eq(rescans(sim, () => sim.setCell(7, 7, { obj: 101, floor: 3 })), 1, '给了 floor ⇒ 重扫(即便 obj 是树)');
  eq(rescans(sim, () => sim.setCell(7, 7, { obj: 0, floor: 0 })), 1, '再改回 floor ⇒ 重扫');

  /* 新块:第一次往还不存在的块里写树,扫描窗口(按块簇划)会变 ⇒ 保守地重扫;同块第二次不再重扫。 */
  eq(rescans(sim, () => sim.setCell(20, 20, { obj: 101 })), 1, '写进还不存在的块 ⇒ 重扫');
  eq(rescans(sim, () => sim.setCell(21, 21, { obj: 101 })), 0, '同一块里再长一棵 ⇒ 不重扫');
  eq(summary(sim), [['SAKURA_ONSEN', 108]], '识别结果仍是 108 分');
});

test('FND229-9 ★ 墙 / 白玉温泉石 109 / 树↔墙互换仍必须重扫,且结果正确', () => {
  const sim = roomSim();
  eq(summary(sim), [['SAKURA_ONSEN', 108]], '基线');

  /* 109 是 SAKURA_ONSEN 的可选件:室内放一个 +5。 */
  eq(rescans(sim, () => sim.setCell(5, 5, { obj: 109 })), 1, '★ 109 不在中性集 ⇒ 重扫');
  eq(summary(sim), [['SAKURA_ONSEN', 113]], '可选件命中 +5 = 113(缓存若被跳过会停在 108)');
  eq(rescans(sim, () => sim.setCell(5, 5, { obj: 0 })), 1, '拿走 109:旧值不中性 ⇒ 重扫');
  eq(summary(sim), [['SAKURA_ONSEN', 108]], '回到 108');

  /* 树 → 墙(旧中性、新非中性)。 */
  eq(rescans(sim, () => sim.setCell(5, 5, { obj: 101 })), 0, '先长树');
  eq(rescans(sim, () => sim.setCell(5, 5, { obj: 351 })), 1, '★ 树换成墙:新值不中性 ⇒ 重扫');
  eq(rescans(sim, () => sim.setCell(5, 5, { obj: 0 })), 1, '墙拆了 ⇒ 重扫');

  /* 墙 → 树(旧非中性、新中性):把东墙砍成树 ⇒ 房子漏了。 */
  eq(rescans(sim, () => sim.setCell(10, 5, { obj: 101 })), 1, '★ 墙换成树:旧值不中性 ⇒ 重扫');
  eq(summary(sim), [], '东墙变成树 ⇒ 树不挡路,房间不再闭合');
  eq(rescans(sim, () => sim.setCell(10, 5, { obj: 351 })), 1, '树换回墙 ⇒ 重扫');
  eq(summary(sim), [['SAKURA_ONSEN', 108]], '房间恢复');
});

test('FND229-10 ★ 不重扫的结果与强制重扫逐格一致(室内种满树 + 室外散树)', () => {
  const snap = (s: WorldSim): { scan: unknown; cells: unknown } => ({ scan: s.lastRoomScan, cells: s.lastRoomCells });
  const sim = roomSim();
  sim.rooms();
  for (let y = 4; y <= 9; y += 1) {
    for (let x = 4; x <= 9; x += 1) {
      if (x === 6 && y === 6) continue;
      sim.setCell(x, y, { obj: 118 });
    }
  }
  sim.setCell(7, 7, { obj: 130 });
  for (const [x, y] of [[1, 1], [12, 12], [14, 3], [2, 13]]) sim.setCell(x, y, { obj: 101 });
  const n = sim.roomScanCount;
  eq(n, 1, '这些改动一次都没触发重扫');
  const cached = snap(sim);

  (sim as unknown as { roomsDirty: boolean }).roomsDirty = true; /* 强制「不跳过」时的重扫 */
  sim.rooms();
  eq(sim.roomScanCount, n + 1, '强制重扫确实发生了');
  eq(snap(sim), cached, '★ 缓存结果 == 强制重扫结果(房间 id / 配方 / 得分 / 格集合逐项一致)');

  const bare = roomSim(); /* 对照世界:同一份墙与 526、没有任何树 */
  bare.rooms();
  eq(snap(bare), cached, '★ 与「没有任何树」的世界识别结果逐项一致 —— 树确实不参与房间识别');
  ok(sim.lastRoomCells.length === 1 && sim.lastRoomCells[0].length === 36, '36 个内部格(树不占格)');
});

/* ═══════════════════════ 4. 补强:短延迟 / 差分 / 被方块占 / 无再生配置 / 只扫一次 / 中性集 / 慢帧路径 ═══════════════════════ */

test('FND229-11 ★ 再生延迟短于重试间隔时,新条目顶替旧条目(旧的「占着」重试点更晚,也不能保留)', () => {
  const sim = mkSim({ regrowSec: 5 }); /* 5 秒 = 160 帧 < 重试 320 帧 */
  sim.addPlayer('p1', 10.5, 10.5);
  sim.breakBlock(10, 10); /* 帧 0 ⇒ 到期 160 */
  sim.advance(160); /* 帧 160(慢帧):被人占着 ⇒ 重试 160 + 320 = 480 */
  eq(rows(sim), [[10, 10, 101, 480]], '帧 160:被占着,重试到 480');
  sim.setPlayerPos('p1', 30.5, 30.5);
  eq(sim.placeBlock(10, 10, 101).ok, true, '人走开,玩家把同 id 方块放回去');
  sim.advance(16); /* 帧 176 */
  eq(sim.breakBlock(10, 10).ok, true, '帧 176 再拆');
  eq(rows(sim), [[10, 10, 101, 336]], '★ 只有一条,到期 = 176 + 160 = 336(顶替了更晚的 480)');
  sim.advance(160); /* 帧 336(慢帧) */
  eq([sim.blockAt(10, 10), sim.regrownCount, rows(sim)], [101, 1, []], '★ 帧 336 长回(取较晚的 480 会拖到 480)');
});

test('FND229-13 ★ 到期时格上已被玩家放了别的方块:不覆盖,继续每 10 秒重试;方块拆掉后下一次重试才长回', () => {
  const sim = mkSim();
  sim.breakBlock(10, 10); /* 帧 0 ⇒ 到期 640 */
  eq(sim.placeBlock(10, 10, 351).ok, true, '玩家在原地放了一块墙');
  sim.advance(640);
  eq([sim.blockAt(10, 10), sim.regrownCount, rows(sim)], [351, 0, [[10, 10, 101, 960]]], '★ 帧 640:墙还在,没被覆盖,重试到 960');
  sim.advance(320);
  eq([sim.blockAt(10, 10), sim.regrownCount, rows(sim)], [351, 0, [[10, 10, 101, 1280]]], '★ 帧 960:墙还在,重试到 1280');
  eq(sim.breakBlock(10, 10).ok, true, '玩家拆掉自己放的墙(351 不是这格的原生物件 ⇒ 不新增条目)');
  eq(rows(sim), [[10, 10, 101, 1280]], '队列里仍是那一条重试');
  sim.advance(320);
  eq([sim.blockAt(10, 10), sim.regrownCount, rows(sim)], [101, 1, []], '帧 1280:空了,长回');
});

/** 差分判据的参考模型:每格一个到期点,每个慢帧(帧号 % 16 == 0)逐格处理;与被测实现的数据结构无关。 */
function differential(seed: number, regrowSec: number): { regrown: number; retries: number; replaced: number } {
  const rng = mulberry32(seed);
  const sim = mkSim({ regrowSec });
  sim.addPlayer('p1', 30.5, 30.5);
  const delay = Math.round(regrowSec * 32);
  const key = (x: number, y: number): string => `${x},${y}`;
  const obj = new Map<string, number>();
  const due = new Map<string, number>();
  for (const [x, y] of NATURAL_CELLS) obj.set(key(x, y), native(x, y));
  let who: string | null = null;
  let f = 0;
  let regrown = 0;
  let retries = 0;
  let replaced = 0;
  const pickCell = (): [number, number] => NATURAL_CELLS[Math.floor(rng() * NATURAL_CELLS.length)];
  for (let step = 0; step < 3000; step += 1) {
    const r = rng();
    if (r < 0.06) {
      const [x, y] = pickCell();
      const k = key(x, y);
      const cur = obj.get(k)!;
      eq(sim.breakBlock(x, y).ok, cur !== 0, `第 ${step} 步 采 (${x},${y}) 的成败`);
      if (cur !== 0) {
        obj.set(k, 0);
        if (cur === native(x, y)) {
          if (due.has(k)) replaced += 1;
          due.set(k, f + delay);
        }
      }
    } else if (r < 0.11) {
      const [x, y] = pickCell();
      const k = key(x, y);
      const id = [101, 118, 351][Math.floor(rng() * 3)];
      const want = obj.get(k) === 0 && who !== k;
      eq(sim.placeBlock(x, y, id).ok, want, `第 ${step} 步 放 (${x},${y}) 的成败`);
      if (want) obj.set(k, id);
    } else if (r < 0.16) {
      if (rng() < 0.3) {
        who = null;
        sim.setPlayerPos('p1', 30.5, 30.5);
      } else {
        const [x, y] = pickCell();
        who = key(x, y);
        sim.setPlayerPos('p1', x + 0.5, y + 0.5);
      }
    }
    sim.advance(1);
    f += 1;
    // 脱困会把圆心在实心格里的人推出去,所以人占着哪一格不能只按上次传送的目标记,
    // 要在这一帧推进之后按实际位置读;长回和下一步的放置看的都是它。
    const pos = sim.playerPosition('p1');
    who = pos === null ? null : key(Math.floor(pos.x), Math.floor(pos.y));
    if (f % 16 === 0) {
      for (const [k, d] of due) {
        if (d > f) continue;
        if (obj.get(k) !== 0 || who === k) {
          due.set(k, f + 320);
          retries += 1;
        } else {
          const [x, y] = k.split(',').map(Number);
          obj.set(k, native(x, y));
          due.delete(k);
          regrown += 1;
        }
      }
    }
    const want = [...due].map(([k, d]) => {
      const [x, y] = k.split(',').map(Number);
      return [x, y, native(x, y), d];
    }).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const got = rows(sim);
    eq([...got].sort((a, b) => a[1] - b[1] || a[0] - b[0]), want, `第 ${step} 步(帧 ${f}) 队列内容 == 参考模型`);
    for (let i = 1; i < got.length; i += 1) ok(got[i - 1][3] <= got[i][3], `第 ${step} 步 队列按 due 升序`);
    eq(NATURAL_CELLS.map(([x, y]) => sim.blockAt(x, y)), NATURAL_CELLS.map(([x, y]) => obj.get(key(x, y))!), `第 ${step} 步 格上方块`);
    eq(sim.regrownCount, regrown, `第 ${step} 步 累计长回数`);
  }
  return { regrown, retries, replaced };
}

test('FND229-12 ★ 差分:随机采 / 放 / 走位 9000 帧(三种种子与延迟),队列内容、升序、方块、计数逐帧 == 独立参考模型', () => {
  const runs = [differential(1, 20), differential(2, 20), differential(3, 5)];
  const sum = (k: 'regrown' | 'retries' | 'replaced'): number => runs.reduce((a, r) => a + r[k], 0);
  ok(sum('regrown') > 30, `覆盖:长回次数够多(实测 ${sum('regrown')})`);
  ok(sum('retries') > 5, `覆盖:「占着」重试发生过(实测 ${sum('retries')})`);
  ok(sum('replaced') > 5, `覆盖:同格顶替发生过(实测 ${sum('replaced')})`);
});

test('FND229-14 ★ 没配再生的世界读档:队列保持空(无 nativeObjAt / 有 nativeObjAt 但 regrowSec 为 0 都不入队)', () => {
  const db = freshDb();
  const a = mkSim({ roomId: ROOM, seed: SEED });
  a.advance(100);
  a.breakBlock(11, 10);
  a.saveToDb(db, ROOM, T0 + 1);
  const bare = new WorldSim({ sizeCells: SIZE, mobs: false, wiring: false, roomId: ROOM, seed: SEED });
  eq(bare.restoreWorldFromDb(db, ROOM).applied, true, '无再生配置的世界读档成功');
  eq([bare.blockAt(10, 10), bare.blockAt(11, 10), rows(bare)], [101, 0, []], '无 nativeObjAt ⇒ 队列空');
  const noSec = new WorldSim({
    sizeCells: SIZE, mobs: false, wiring: false, roomId: ROOM, seed: SEED, regrowSec: 0, nativeObjAt: native,
  });
  eq(noSec.restoreWorldFromDb(db, ROOM).applied, true, 'regrowSec 为 0 的世界读档成功');
  eq([noSec.blockAt(11, 10), rows(noSec)], [0, []], '★ regrowSec 为 0(再生关闭)⇒ 队列空');
});

test('FND229-15 ★ 扫描只在读档时做一次:读档时每格至多查一次原生表,之后 100 个慢帧一次都不再扫', () => {
  const db = freshDb();
  const a = mkSim({ roomId: ROOM, seed: SEED });
  a.advance(100);
  a.breakBlock(11, 10);
  a.saveToDb(db, ROOM, T0 + 1);
  let calls = 0;
  const counting = (x: number, y: number): number => { calls += 1; return native(x, y); };
  const b = new WorldSim({
    sizeCells: SIZE, mobs: false, wiring: false, roomId: ROOM, seed: SEED, regrowSec: 20, nativeObjAt: counting,
  });
  eq(b.restoreWorldFromDb(db, ROOM).applied, true, '读档成功');
  const atRestore = calls;
  ok(atRestore > 0 && atRestore <= 1024, `读档时查原生表 ${atRestore} 次(4 个块 × 256 格 = 1024 的上界,每格至多一次)`);
  eq(rows(b), [[11, 10, 101, 740]], '队列已重建');
  b.advance(1600);
  eq(calls, atRestore, '★ 读档之后 100 个慢帧(含再生出队)一次都没再扫原生表');
  eq([b.blockAt(11, 10), rows(b)], [101, []], '该格如期长回');
});

test('FND229-16 ★ 房间中性集的真值表(0 与 101..130 去掉配方里出现的 109;边界 100 / 131 / 墙 / 家具都不中性)', () => {
  const table: [number, boolean][] = [
    [0, true], [100, false], [101, true], [108, true], [109, false], [110, true], [118, true], [130, true],
    [131, false], [351, false], [357, false], [526, false], [4095, false],
  ];
  for (const [id, want] of table) eq(isRoomNeutralObj(id), want, `isRoomNeutralObj(${id})`);
});

test('FND229-17 ★ 慢帧路径:采集 + 再生一整轮(含慢帧里的出队写入)没有任何一次房间重扫;拆墙仍会重扫', () => {
  const sim = mkSim();
  for (let y = 22; y <= 29; y += 1) {
    for (let x = 22; x <= 29; x += 1) {
      sim.setCell(x, y, { obj: x === 22 || y === 22 || x === 29 || y === 29 ? 351 : 0 });
    }
  }
  sim.setCell(25, 25, { obj: 526 });
  eq(summary(sim), [['SAKURA_ONSEN', 108]], '基线:一间 108 分的温泉馆');
  const scans = sim.roomScanCount;
  sim.breakBlock(11, 10);
  sim.advance(656); /* 帧 656:帧 640 的慢帧里树长回来了 */
  eq(sim.blockAt(11, 10), 101, '树按时长回(出队写入发生在慢帧里)');
  eq(sim.roomScanCount, scans, '★ 采 + 长回两次地形写入,慢帧里一次整图重扫都没有');
  eq(summary(sim), [['SAKURA_ONSEN', 108]], '识别结果不变');
  /* 负对照:拆一面墙,下一个慢帧必须重扫,房间不再闭合。 */
  sim.breakBlock(22, 25);
  sim.advance(16); /* 帧 672(慢帧) */
  eq([sim.roomScanCount, sim.lastRoomScan.length], [scans + 1, 0], '★ 拆墙 ⇒ 慢帧重扫一次,房间不再闭合');
});

report('WS-FND-229');

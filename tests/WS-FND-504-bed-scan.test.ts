/**
 * WS-FND-504 · a7impl 步 2:床位扫描 —— 把「一间含床的闭合房间」读成一组确定、可排序的床位。
 *
 * ## 为什么要有这一层
 * ```text
 *   繁衍内核 BreedWorldPort 要的是 { homeRoomId, bedKey }(npc_breed.ts 的 BedRef):
 *   内核不挑床,「同一世界状态下 findFreeBed 必须返回同一张床」由世界侧保证(按 bedKey 字典序取第一张)。
 *   床位口径(items.ts:300,301):517 云端软绵绵单人床 = 1 床位;518 双层上下铺木床 = 2 床位。
 *   518 在世界里只占一格(探针实测),所以同一格展开成 #0 / #1 两个床位。
 *   房间 id 取格集里「先 y 后 x 最小」的那一格:`room@x,y`。同一间屋、同一批格 ⇒ 同一个 id,
 *   与格集枚举顺序、房间在 rooms() 里的下标都无关。
 * ```
 *
 * ## 守的是
 *   1  床位口径:517 → 1、518 → 2,两条具名常量
 *   2  houseIdOf:先 y 后 x 最小的格;与格枚举顺序无关;空格集 ⇒ null
 *   3  scanHouseBeds:单人床 1 个、双层床 2 个(同格 #0 / #1)、非床物品与无床房间不产出
 *   4  排序:bedKey 按**字符串**升序(与 WS-FND-212 假世界「字典序取第一张」同口径,10 排在 6 前面)
 *   5  与格枚举顺序无关:洗牌后结果逐位相同
 *   6  parseBedKey:往返一致;乱写的 key ⇒ null
 *   7  真世界:盖闭合房间摆 517 + 518,经 rooms() 与 lastRoomCells 读出的床位正确
 *   8  真世界:只有 518 ⇒ 2 个床位;无床房间 ⇒ 0 个
 *   9  真世界:同一世界连扫两次,房间 id 与床位逐位相同(确定性)
 *
 * 运行:`tsx tests/WS-FND-504-bed-scan.test.ts`
 */

import { eq, ok, report, test, mulberry32 } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

/* 动态引入并兜底「模块不存在」:改前代码没有这个文件,要红在具名断言上,而不是整进程崩(照 WS-FND-311)。 */
const bedMod = await import('../server/src/npc/bed_scan.ts').then((m) => m, () => null);
function need<T>(m: T | null, what: string): T {
  if (m === null) throw new Error(`${what} 不存在(改前代码没有这个文件)`);
  return m;
}

const WALL = 351;
const DOOR = 363;
const BED1 = 517;
const BED2 = 518;

type Cell = { x: number; y: number };

/** 矩形格集:x ∈ [x0, x1]、y ∈ [y0, y1]。 */
function rect(x0: number, y0: number, x1: number, y1: number): Cell[] {
  const out: Cell[] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) out.push({ x, y });
  return out;
}

/** 假地形:`"x,y" → 物品 id`,没摆的格是 0。 */
function objMap(items: { id: number; x: number; y: number }[]): (x: number, y: number) => number {
  const m = new Map<string, number>();
  for (const it of items) m.set(`${it.x},${it.y}`, it.id);
  return (x, y) => m.get(`${x},${y}`) ?? 0;
}

const keysOf = (spots: { bedKey: string }[]): string[] => spots.map((s) => s.bedKey);

/* ---------- 纯函数 ---------- */

test('FND504-1 床位口径:517 → 1、518 → 2', () => {
  const { BED_SLOTS } = need(bedMod, 'bed_scan.ts');
  eq(BED_SLOTS[BED1], 1, '517 单人床 = 1 床位');
  eq(BED_SLOTS[BED2], 2, '518 双层床 = 2 床位');
  eq(Object.keys(BED_SLOTS).length, 2, '只认这两种床,不多不少');
});

test('FND504-2 houseIdOf:先 y 后 x 最小的格;与枚举顺序无关;空 ⇒ null', () => {
  const { houseIdOf } = need(bedMod, 'bed_scan.ts');
  const cells: Cell[] = [{ x: 9, y: 3 }, { x: 2, y: 5 }, { x: 7, y: 3 }, { x: 4, y: 8 }];
  eq(houseIdOf(cells), 'room@7,3', 'y 最小的是 3,其中 x 最小的是 7(不是整体 x 最小的 2)');
  eq(houseIdOf([...cells].reverse()), 'room@7,3', '倒序枚举结果相同');
  eq(houseIdOf([]), null, '没有格 ⇒ 没有房间 id');
});

test('FND504-3 scanHouseBeds:单人床 1 个、双层床 2 个(同格 #0 / #1)', () => {
  const { scanHouseBeds, houseIdOf } = need(bedMod, 'bed_scan.ts');
  const cells = rect(3, 3, 5, 5);
  const spots = scanHouseBeds(cells, objMap([{ id: BED1, x: 4, y: 5 }, { id: BED2, x: 5, y: 3 }]));
  eq(keysOf(spots), ['bed@4,5#0', 'bed@5,3#0', 'bed@5,3#1'], '1 + 2 = 3 个床位');
  const rid = houseIdOf(cells);
  ok(spots.every((s) => s.homeRoomId === rid), '每个床位的 homeRoomId 都是这间屋的 id');
  eq(rid, 'room@3,3', '这间屋的 id');
  const s518 = spots.filter((s) => s.x === 5 && s.y === 3);
  eq(s518.length, 2, '双层床两个床位落在同一格');
});

test('FND504-4 非床物品与无床房间不产出床位', () => {
  const { scanHouseBeds } = need(bedMod, 'bed_scan.ts');
  const cells = rect(3, 3, 5, 5);
  eq(scanHouseBeds(cells, objMap([])).length, 0, '空房间 ⇒ 0');
  eq(scanHouseBeds(cells, objMap([{ id: WALL, x: 4, y: 4 }, { id: DOOR, x: 3, y: 5 }])).length, 0, '墙与门不是床');
  eq(scanHouseBeds([], objMap([{ id: BED1, x: 4, y: 4 }])).length, 0, '床不在格集里 ⇒ 不算(格集是房间内部)');
});

test('FND504-5 排序:bedKey 按字符串升序(10 排在 6 前面)', () => {
  const { scanHouseBeds } = need(bedMod, 'bed_scan.ts');
  const cells = rect(6, 6, 10, 6);
  const spots = scanHouseBeds(cells, objMap([{ id: BED1, x: 10, y: 6 }, { id: BED1, x: 6, y: 6 }]));
  eq(keysOf(spots), ['bed@10,6#0', 'bed@6,6#0'], '字典序 "bed@10" < "bed@6"');
  const keys = keysOf(spots);
  ok(keys.every((k, i) => i === 0 || keys[i - 1]! < k), '严格升序');
});

test('FND504-6 与格枚举顺序无关:洗牌后逐位相同', () => {
  const { scanHouseBeds } = need(bedMod, 'bed_scan.ts');
  const cells = rect(3, 3, 8, 8);
  const objAt = objMap([{ id: BED2, x: 4, y: 4 }, { id: BED1, x: 7, y: 5 }, { id: BED1, x: 3, y: 8 }]);
  const base = scanHouseBeds(cells, objAt);
  eq(base.length, 4, '2 + 1 + 1');
  const rng = mulberry32(504);
  for (let round = 0; round < 5; round += 1) {
    const shuffled = [...cells];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    eq(JSON.stringify(scanHouseBeds(shuffled, objAt)), JSON.stringify(base), `第 ${round} 次洗牌结果相同`);
  }
});

test('FND504-7 parseBedKey:往返一致;乱写 ⇒ null', () => {
  const { parseBedKey, scanHouseBeds } = need(bedMod, 'bed_scan.ts');
  const spots = scanHouseBeds(rect(6, 6, 10, 6), objMap([{ id: BED2, x: 10, y: 6 }]));
  for (const s of spots) {
    const p = parseBedKey(s.bedKey);
    ok(p !== null, `${s.bedKey} 能解析`);
    eq(p?.x, s.x, 'x 往返');
    eq(p?.y, s.y, 'y 往返');
  }
  eq(parseBedKey('bed@8,6#1')?.slot, 1, '槽号');
  for (const bad of ['', 'bed', 'bed@8,6', 'bed@a,b#0', 'bed@8,6#', 'room@8,6#0', 'bed@8,6#0x']) {
    eq(parseBedKey(bad), null, `「${bad}」不是合法床位键`);
  }
});

/* ---------- 真世界:口径取自 rooms() 与 lastRoomCells(两者按下标一一对应) ---------- */

/** 盖一间 9×9 的闭合屋(内部 7×7 = 49 格,左上内角 (4,4)),按给定床位摆放,返回世界与关闭函数。 */
function buildHouse(beds: { id: number; x: number; y: number }[]): { sim: WorldSim; close: () => void } {
  const a = assemble({
    roomId: 'r_a7impl_504', ownerId: 'p1', clock: { nowMs: () => 0 }, sizeCells: 24, mobs: false,
    rng: mulberry32(11), memory: true, db: null, archiveSink: null,
  });
  a.runtime.join({ userId: 'p1' });
  const sim = a.host as unknown as WorldSim;
  const x0 = 3;
  const y0 = 3;
  const w = 9;
  for (let dy = 0; dy < w; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      const edge = dx === 0 || dy === 0 || dx === w - 1 || dy === w - 1;
      sim.setCell(x0 + dx, y0 + dy, edge ? { obj: WALL, floor: 1, elev: 1 } : { floor: 1, elev: 1 });
    }
  }
  sim.setCell(x0 + 3, y0 + w - 1, { obj: DOOR, floor: 1, elev: 1 });
  for (const b of beds) sim.setCell(b.x, b.y, { obj: b.id });
  return { sim, close: () => { a.runtime.close(); } };
}

/** 读第一间房的床位(先 rooms() 触发刷新,再取同下标的格集)。 */
function scanFirstHouse(sim: WorldSim): { count: number; spots: ReturnType<NonNullable<typeof bedMod>['scanHouseBeds']>; rid: string | null } {
  const { scanHouseBeds, houseIdOf } = need(bedMod, 'bed_scan.ts');
  const rooms = sim.rooms();
  const cells = sim.lastRoomCells[0] ?? [];
  const n = Math.min(rooms.length, sim.lastRoomCells.length);
  return { count: n, spots: scanHouseBeds(cells, (x, y) => sim.blockAt(x, y)), rid: houseIdOf(cells) };
}

test('FND504-8 真世界:517 + 518 同屋 ⇒ 3 个床位,id 是房间左上内角', () => {
  need(bedMod, 'bed_scan.ts');
  const { sim, close } = buildHouse([{ id: BED1, x: 6, y: 6 }, { id: BED2, x: 8, y: 6 }]);
  try {
    const r = scanFirstHouse(sim);
    eq(r.count, 1, '世界里一间房');
    eq(r.rid, 'room@4,4', '内部 7×7 的最小格是 (4,4)');
    eq(keysOf(r.spots), ['bed@6,6#0', 'bed@8,6#0', 'bed@8,6#1'], '1 + 2 个床位');
    ok(r.spots.every((s) => s.homeRoomId === 'room@4,4'), 'homeRoomId 一致');
  } finally { close(); }
});

test('FND504-9 真世界:只有 518 ⇒ 2 个床位;无床 ⇒ 0 个', () => {
  need(bedMod, 'bed_scan.ts');
  const only518 = buildHouse([{ id: BED2, x: 6, y: 6 }]);
  try {
    eq(keysOf(scanFirstHouse(only518.sim).spots), ['bed@6,6#0', 'bed@6,6#1'], '一张双层床 = 2 个床位');
  } finally { only518.close(); }
  const none = buildHouse([]);
  try {
    const r = scanFirstHouse(none.sim);
    eq(r.count, 1, '无床的屋子照样是一间房');
    eq(r.spots.length, 0, '无床 ⇒ 0 个床位');
  } finally { none.close(); }
});

test('FND504-10 真世界:连扫两次,房间 id 与床位逐位相同', () => {
  need(bedMod, 'bed_scan.ts');
  const { sim, close } = buildHouse([{ id: BED1, x: 5, y: 9 }, { id: BED2, x: 9, y: 5 }]);
  try {
    const a = scanFirstHouse(sim);
    const b = scanFirstHouse(sim);
    eq(JSON.stringify(b), JSON.stringify(a), '同一世界状态 ⇒ 同一结果');
    eq(a.spots.length, 3, '1 + 2');
  } finally { close(); }
});

report('WS-FND-504-bed-scan');

/**
 * WS-FND-420 · G24:屋顶透明做成真功能(走到主世界房子门前 / 站到占地上,这一座房子的屋顶淡出,走开后恢复)
 *
 * ## 玩家屏幕上多了什么
 * 修前:真屋顶是 `building_boxes.ts` 的不透明实心盒子,墙与屋顶同一个 mesh、同一个材质,从不淡出;
 * 修后:纯模块 `client/src/stage/roof_fade.ts` 判「该淡哪一座」,`boot.ts` 把屋顶格从墙几何里分出来单独成 mesh,
 *   每帧把淡出结果写进屋顶 mesh 的顶点 alpha(完全不透明时仍用不透明材质,与淡出前同一画面)。
 *
 * ## 触发条件为什么是「门前 / 占地」
 * `shared/world/passable.ts` 把门 363..371 与屋顶格 372..376 都列为实心,房子内圈全是屋顶格,玩家物理上进不了街景房。
 * 能走到的「走进房子」只有站到门前;占地上只有取证服传送 / 将来开放可走门之后才到得了。两者落在同一个判据上。
 *
 * ## 判据分四组
 *   1~6   真世界数据(`overworld()` 全图 512,独立标签算法当参照):13 座 / 135 格;门前与占地淡出整座、远处不受影响、
 *         块没到按「不淡」、逐格扫一圈对拍「只淡玩家所在那一座,不淡半座」;
 *   7~9   合成夹具(主世界相邻房子最小间隙 5 格,相邻场景只能合成):间隙 0 的两座房只淡一座、对角相接不并片、上界与超限;
 *   10~13 淡入淡出驱动(时长走 `ROOF_FADE_SEC`、不抖、切换时旧淡回新淡出、完全恢复后版本号不再变);
 *   14~15 屋顶几何(墙 / 屋顶分离、RGBA 顶点 alpha);
 *   16~19 源码文本:模块只依赖 shared + stage、不是人造 demo 掩码;`boot.ts` 的接线点(去注释后再判)。
 *   21    拆分前后的面按「质心 + 法线」签名对拍(设计图 192 / 主世界 512 真块):少掉 0 面、多出的面全是水平面、数量等于实测字面量。
 *
 * ⚠️ `harness.test()` 不等待 async 回调,本文件所有回调同步;被测模块放顶层 `await import`,
 *   改前没有这个文件 ⇒ 每条判据各自红,而不是整个套件崩。
 * ⚠️ 基线上红只因「缺模块 / 缺接线」,这不算有牙;牙来自改坏验证(`roof_mutate.py`)。
 */
import { readFileSync } from 'node:fs';
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import { packTile } from '../shared/types/tile.ts';
import { overworld } from '../shared/world/overworld.ts';
import { isSolidObj } from '../shared/world/passable.ts';
import { buildRoofMask, labelRoofComponents } from '../client/src/stage/roof_transparency.ts';
import { planBuildingBoxes } from '../client/src/stage/building_boxes.ts';
import { buildDesignChunks } from '../client/src/stage/design_world.ts';
import type { ChunkInput } from '../client/src/stage/tile_mesh.ts';

type RF = typeof import('../client/src/stage/roof_fade.ts');
const RF_PATH = '../client/src/stage/roof_fade.ts';
const rfMod: RF | null = await import(RF_PATH).then((m) => m as RF, () => null);
function need(): RF {
  if (rfMod === null) throw new Error('client/src/stage/roof_fade.ts 不存在(改前代码没有这个文件)');
  return rfMod;
}

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────────────────── 独立真值:字面量,不借被测导出 ───────────────────────── */

const N = 512;
const ROOF_LO = 372;
const ROOF_HI = 376;
const CHIMNEY = 384;
const DOOR_LO = 363;
const DOOR_HI = 369;
const KEY_STRIDE = 65536;
const FADE_SEC = 0.22;
const MIN_ALPHA = 0.15;
const MAX_READS = 25 + 4 * 25 + 4 * 100;

const K = (x: number, y: number): number => y * KEY_STRIDE + x;
const cheb = (ax: number, ay: number, bx: number, by: number): number => Math.max(Math.abs(ax - bx), Math.abs(ay - by));
const isMember = (o: number): boolean => (o >= ROOF_LO && o <= ROOF_HI) || o === CHIMNEY;
const isDoorObj = (o: number): boolean => o >= DOOR_LO && o <= DOOR_HI;
/** 不借 `unpackTile`:obj 在 Bits 16..27。 */
const objOfTile = (v: number): number => (v >>> 16) & 0xfff;

const TILES = overworld().tiles as ArrayLike<number>;
const objAtW = (x: number, y: number): number => (x < 0 || y < 0 || x >= N || y >= N ? 0 : objOfTile(TILES[y * N + x]!));

/** 全图 512 切成 16×16 块,键 `"cx,cy"`(与 `blueprint_tiles.ts` 的块表同一口径)。 */
function tableOf(tiles: ArrayLike<number>, side: number): Map<string, Uint32Array> {
  const t = new Map<string, Uint32Array>();
  for (let cy = 0; cy < side / 16; cy += 1) {
    for (let cx = 0; cx < side / 16; cx += 1) {
      const a = new Uint32Array(256);
      for (let by = 0; by < 16; by += 1) {
        for (let bx = 0; bx < 16; bx += 1) a[by * 16 + bx] = tiles[(cy * 16 + by) * side + cx * 16 + bx]!;
      }
      t.set(`${cx},${cy}`, a);
    }
  }
  return t;
}
const TABLE = tableOf(TILES, N);
const chunkKeyOf = (x: number, y: number): string => `${Math.floor(x / 16)},${Math.floor(y / 16)}`;

interface Door { x: number; y: number; dx: number; dy: number }
interface RefHouse { xy: [number, number][]; keys: number[]; doors: Door[] }

/** 参照实现:全图扫屋顶成员(372..376 + 384),4 邻连通成一座;门 = 屋顶格 4 邻里的 363..369,(dx,dy) = 从屋顶指向门的方向(= 门的朝外方向)。 */
function refHouses(): RefHouse[] {
  const DIRS: ReadonlyArray<readonly [number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const seen = new Uint8Array(N * N);
  const out: RefHouse[] = [];
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      if (seen[y * N + x] === 1 || !isMember(objAtW(x, y))) continue;
      const xy: [number, number][] = [];
      const doors = new Map<number, Door>();
      const stack: [number, number][] = [[x, y]];
      seen[y * N + x] = 1;
      while (stack.length > 0) {
        const [cx, cy] = stack.pop()!;
        xy.push([cx, cy]);
        for (const [dx, dy] of DIRS) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
          const o = objAtW(nx, ny);
          if (isDoorObj(o)) doors.set(K(nx, ny), { x: nx, y: ny, dx, dy });
          if (seen[ny * N + nx] === 1 || !isMember(o)) continue;
          seen[ny * N + nx] = 1;
          stack.push([nx, ny]);
        }
      }
      out.push({ xy, keys: xy.map(([a, b]) => K(a, b)).sort((p, q) => p - q), doors: [...doors.values()] });
    }
  }
  return out;
}
const REF: RefHouse[] = refHouses();

const realRead = (m: RF, table: ReadonlyMap<string, ArrayLike<number>> = TABLE) =>
  (x: number, y: number): number | undefined => m.houseRoofTileAt(table, x, y);
/** 站在格 (x, y) 的中心。 */
const scanAt = (m: RF, x: number, y: number, table?: ReadonlyMap<string, ArrayLike<number>>) =>
  m.findHouseRoof(realRead(m, table), x + 0.5, y + 0.5);

/* ───────────────────────── 合成夹具 ───────────────────────── */

const tileOf = (obj: number): number => packTile({ elev: 1, base: 1, floor: 0, wire: 0, obj, meta: 0 });
const EMPTY_TILE = tileOf(0);
type Grid = Map<number, number>;
const put = (g: Grid, x: number, y: number, obj: number): void => { g.set(K(x, y), tileOf(obj)); };
/** 一座房:外圈墙 351、内圈屋顶 372、下边墙上 `doorX` 处一个门 363;返回内圈屋顶格键(升序)。 */
function house(g: Grid, x0: number, y0: number, w: number, h: number, doorX: number): number[] {
  const inner: number[] = [];
  for (let y = y0; y < y0 + h; y += 1) {
    for (let x = x0; x < x0 + w; x += 1) {
      const ring = x === x0 || x === x0 + w - 1 || y === y0 || y === y0 + h - 1;
      put(g, x, y, ring ? 351 : ROOF_LO);
      if (!ring) inner.push(K(x, y));
    }
  }
  put(g, doorX, y0 + h - 1, DOOR_LO);
  return inner.sort((a, b) => a - b);
}
const readOf = (g: Grid, unloaded: (x: number, y: number) => boolean = () => false) =>
  (x: number, y: number): number | undefined => (unloaded(x, y) ? undefined : (g.get(K(x, y)) ?? EMPTY_TILE));

/* ───────────────────────── 1 真世界数据 ───────────────────────── */

test('FND420-1 真世界屋顶数据:13 座 / 135 格 / 最大 28 格,与 roof_transparency 的另一份标签算法同值;全部落在本地 64×64 之外(不是人造印章)', () => {
  const sizes = REF.map((h) => h.xy.length).sort((a, b) => a - b);
  eq(REF.length, 13, '主世界屋顶连通域 13 座');
  eq(sizes.reduce((a, b) => a + b, 0), 135, '屋顶成员格共 135');
  eq(sizes[sizes.length - 1], 28, '最大一座 28 格');
  const lab = labelRoofComponents(buildRoofMask(TILES, N, N));
  eq(lab.count, 13, '另一份标签算法也数出 13 座');
  eq([...lab.sizes].sort((a, b) => a - b), sizes, '两份算法的各座大小逐个相同');
  ok(REF.every((h) => h.xy.every(([x, y]) => x >= 64 || y >= 64)), '135 格全部在 64×64 之外:旧 demo 印章 (44,44) 解释不了它们');
  ok(REF.every((h) => h.doors.length === 1), '每座恰有一个门(363..369)贴着屋顶');
  /* 站得上去才算「走得进」:门朝外一格必须可走(不是实心),否则「门前触发」是纸面功能 */
  for (const h of REF) {
    for (const d of h.doors) ok(!isSolidObj(objAtW(d.x + d.dx, d.y + d.dy)), `门 (${d.x},${d.y}) 朝外一格 (${d.x + d.dx},${d.y + d.dy}) 是实心,玩家站不到门前`);
  }
});

/* ───────────────────────── 2 常量 / 上界 ───────────────────────── */

test('FND420-2 常量与每帧读格上界(期望写字面量):占地 1、门前 2、泛洪上限 100、上界 525 = 25 + 4×25 + 4×100', () => {
  const m = need();
  eq([m.HOUSE_ROOF_FOOT_REACH, m.HOUSE_ROOF_DOOR_REACH, m.HOUSE_ROOF_MAX_CELLS], [1, 2, 100], '触达距离与泛洪上限');
  eq([m.HOUSE_ROOF_DOOR_MIN, m.HOUSE_ROOF_DOOR_MAX, m.HOUSE_ROOF_KEY_STRIDE], [DOOR_LO, DOOR_HI, KEY_STRIDE], '门号段与格键步长');
  eq(m.HOUSE_ROOF_MAX_READS, MAX_READS, '每帧最坏读格数 = 窗口 25 + 门邻格 4×25 + 泛洪 4×100');
  eq(m.houseRoofKey(3, 2), 2 * KEY_STRIDE + 3, '格键 = y × 65536 + x');
});

/* ───────────────────────── 3 门前 / 占地 ───────────────────────── */

test('FND420-3 真世界:走到每座房门前 1~2 格 ⇒ 淡整座(与参照集合逐格相同);门前 3 格 ⇒ 不淡', () => {
  const m = need();
  let checked = 0;
  for (const h of REF) {
    for (const d of h.doors) {
      for (const k of [1, 2]) {
        const s = scanAt(m, d.x + d.dx * k, d.y + d.dy * k);
        eq([...s.cells], h.keys, `门 (${d.x},${d.y}) 朝外 ${k} 格:应淡整座 ${h.keys.length} 格`);
        ok(s.reads <= m.HOUSE_ROOF_MAX_READS, `读格数 ${s.reads} 超上界`);
        checked += 1;
      }
      const far = scanAt(m, d.x + d.dx * 3, d.y + d.dy * 3);
      eq([...far.cells], [], `门 (${d.x},${d.y}) 朝外 3 格:不淡`);
    }
  }
  eq(checked, 26, '13 座 × 门前 1、2 格 = 26 个位置');
});

test('FND420-4 真世界:站到房子占地上(取证服传送可达)每一个屋顶格 / 烟囱格 ⇒ 淡整座;集合升序且 cells[0] 是最小格键', () => {
  const m = need();
  for (const h of REF) {
    for (const [x, y] of h.xy) {
      const s = scanAt(m, x, y);
      eq([...s.cells], h.keys, `占地格 (${x},${y})`);
    }
    const s0 = scanAt(m, h.xy[0]![0], h.xy[0]![1]);
    eq(s0.cells[0], Math.min(...h.keys), 'cells[0] 是整座的稳定身份(最小格键)');
  }
});

/* ───────────────────────── 4 逐格扫一圈 ───────────────────────── */

test('FND420-5 真世界逐格对拍:每座房包围盒外扩 5 格内的每个位置,结果要么空、要么恰是某一座的整座集合(不淡半座、不淡错座),触发区域与独立判法一致', () => {
  const m = need();
  /** 独立判法:屋顶成员 Chebyshev ≤ 1,或贴着屋顶的门 Chebyshev ≤ 2。 */
  const zone = (px: number, py: number): number[] => REF.flatMap((h, i) =>
    (h.xy.some(([x, y]) => cheb(px, py, x, y) <= 1) || h.doors.some((d) => cheb(px, py, d.x, d.y) <= 2)) ? [i] : []);
  const bad: string[] = [];
  let inZone = 0;
  let outZone = 0;
  let worstReads = 0;
  for (const h of REF) {
    const xs = h.xy.map((c) => c[0]);
    const ys = h.xy.map((c) => c[1]);
    for (let y = Math.min(...ys) - 5; y <= Math.max(...ys) + 5; y += 1) {
      for (let x = Math.min(...xs) - 5; x <= Math.max(...xs) + 5; x += 1) {
        const z = zone(x, y);
        const s = scanAt(m, x, y);
        worstReads = Math.max(worstReads, s.reads);
        const got = [...s.cells];
        if (z.length === 0) {
          outZone += 1;
          if (got.length !== 0 && bad.length < 5) bad.push(`(${x},${y}) 触发区外却淡了 ${got.length} 格`);
        } else {
          inZone += 1;
          const okSet = z.some((j) => JSON.stringify(REF[j]!.keys) === JSON.stringify(got));
          if (!okSet && bad.length < 5) bad.push(`(${x},${y}) 触发区内却得到 ${got.length} 格,不是任一候选整座(候选 ${z.join('/')})`);
        }
      }
    }
  }
  console.log(`[420 读数] 逐格对拍:区内 ${inZone} 个位置、区外 ${outZone} 个位置;最坏读格数 ${worstReads}(上界 ${MAX_READS})`);
  eq(bad, [], '对拍不一致');
  ok(inZone > 200 && outZone > 200, '两类位置都要有足够样本');
  ok(worstReads <= MAX_READS, `最坏读格数 ${worstReads} 超上界`);
});

/* ───────────────────────── 5 远处 / 块未到 ───────────────────────── */

test('FND420-6 屋外远处不受影响:出生点与 300 个随机远处位置 ⇒ 不淡、只读 25 格(窗口),越界 / NaN ⇒ 不淡且不抛', () => {
  const m = need();
  const farFromAll = (x: number, y: number): boolean =>
    REF.every((h) => h.xy.every(([a, b]) => cheb(x, y, a, b) >= 6) && h.doors.every((d) => cheb(x, y, d.x, d.y) >= 6));
  const spawn = scanAt(m, 256, 260);
  eq([...spawn.cells], [], '出生点 (256,260) 不淡');
  const rnd = mulberry32(420);
  let n = 0;
  while (n < 300) {
    const x = Math.floor(rnd() * N);
    const y = Math.floor(rnd() * N);
    if (!farFromAll(x, y)) continue;
    const s = scanAt(m, x, y);
    eq([...s.cells], [], `(${x},${y}) 远离所有房子,不该淡`);
    eq(s.reads, 25, `(${x},${y}) 远处只该读窗口 25 格`);
    n += 1;
  }
  eq([...scanAt(m, -3, -3).cells], [], '世界外 (-3,-3):不淡');
  eq([...scanAt(m, 1000, 1000).cells], [], '世界外 (1000,1000):不淡');
  eq([...m.findHouseRoof(realRead(m), Number.NaN, 5).cells], [], 'NaN 坐标:不淡');
  eq(m.findHouseRoof(realRead(m), Number.POSITIVE_INFINITY, 5).reads, 0, '非有限坐标:一格都不读');
});

test('FND420-7 块没到按「不淡」:窗口所在块缺失 ⇒ 不淡;屋顶跨块、缺的那块不在窗口里 ⇒ 整座放弃(宁可不淡也不淡半座)', () => {
  const m = need();
  /* 窗口块缺:整表为空,任何位置都不淡 */
  eq([...scanAt(m, 243, 275, new Map()).cells], [], '空块表:不淡、不抛');
  /* 找跨块的房子:屋顶格分属不止一个块 */
  let exercised = 0;
  for (const h of REF) {
    const chunks = new Set(h.xy.map(([x, y]) => chunkKeyOf(x, y)));
    if (chunks.size < 2) continue;
    const d = h.doors[0]!;
    const px = d.x + d.dx * 2;
    const py = d.y + d.dy * 2;
    const windowChunks = new Set<string>();
    for (let y = py - 2; y <= py + 2; y += 1) for (let x = px - 2; x <= px + 2; x += 1) windowChunks.add(chunkKeyOf(x, y));
    eq([...scanAt(m, px, py).cells], h.keys, '块齐全时淡整座');
    for (const ck of chunks) {
      if (windowChunks.has(ck)) continue;
      const missing = new Map(TABLE);
      missing.delete(ck);
      eq([...scanAt(m, px, py, missing).cells], [], `缺块 ${ck}(屋顶有格在里面、窗口不在里面):整座按不淡`);
      exercised += 1;
    }
  }
  console.log(`[420 读数] 块未到:跨块房子的缺块场景共 ${exercised} 个`);
  ok(exercised >= 1, '至少要有一个真的跨块场景被验到(例如 (242..244, 271..272) 跨 y 块 16 / 17)');
});

/* ───────────────────────── 6 合成夹具 ───────────────────────── */

test('FND420-8 相邻房子只淡一座(合成夹具:两座房外墙紧挨、间隙 0):近的那座、平手取格键小的那座,绝不混进另一座', () => {
  const m = need();
  const g: Grid = new Map();
  const A = house(g, 9, 10, 5, 4, 12);   /* 墙 x 9..13,内圈 x 10..12,门 (12,13) */
  const B = house(g, 14, 10, 5, 4, 15);  /* 墙 x 14..18,内圈 x 15..17,门 (15,13);与 A 的墙紧挨 */
  eq(A.length, 6, 'A 内圈 6 格');
  eq(B.length, 6, 'B 内圈 6 格');
  const rd = readOf(g);
  const at = (x: number, y: number): number[] => [...m.findHouseRoof(rd, x + 0.5, y + 0.5).cells];
  eq(at(13, 15), A, '(13,15) 两座的门都在 2 格内、一样远 ⇒ 取格键小的 A');
  eq(at(14, 14), B, '(14,14) B 的门 1 格、A 的门 2 格 ⇒ 近的 B');
  eq(at(12, 14), A, '(12,14) 只有 A 的门在触达内 ⇒ A');
  eq(at(16, 15), B, '(16,15) 只有 B 的门在触达内 ⇒ B');
  eq(at(13, 12), A, '(13,12) 站在 A 的墙上、贴着 A 的屋顶 ⇒ A(B 的门也在 2 格内,仍只淡 A)');
  eq(at(14, 12), B, '(14,12) 站在 B 的墙上、贴着 B 的屋顶 ⇒ B');
  for (let y = 5; y <= 18; y += 1) {
    for (let x = 4; x <= 23; x += 1) {
      const c = at(x, y);
      ok(c.length === 0 || JSON.stringify(c) === JSON.stringify(A) || JSON.stringify(c) === JSON.stringify(B), `(${x},${y}) 淡出集合混了两座:${c.length} 格`);
    }
  }
});

test('FND420-9 对角相接不并片(4 邻、不是 8 邻);烟囱 384 算成员;门格 370 窗不算门;非屋顶 obj 不触发', () => {
  const m = need();
  const g: Grid = new Map();
  put(g, 30, 30, ROOF_LO); put(g, 31, 30, ROOF_LO);          /* X:两格 */
  put(g, 32, 31, ROOF_LO); put(g, 33, 31, ROOF_LO);          /* Y:与 X 只在 (31,30)-(32,31) 对角相接 */
  const rd = readOf(g);
  eq([...m.findHouseRoof(rd, 30.5, 30.5).cells], [K(30, 30), K(31, 30)], '站在 X 上只淡 X 两格,不顺着对角漏进 Y');
  put(g, 31, 29, CHIMNEY);
  eq([...m.findHouseRoof(rd, 30.5, 30.5).cells], [K(31, 29), K(30, 30), K(31, 30)], '烟囱 384 与屋顶 4 邻相连 ⇒ 算同一座的成员');
  const w: Grid = new Map();
  put(w, 50, 50, ROOF_LO);
  put(w, 50, 51, 370);                                        /* 窗:不是门 */
  eq([...m.findHouseRoof(readOf(w), 50.5, 53.5).cells], [], '窗 370 不触发门前淡出');
  const d: Grid = new Map();
  put(d, 50, 50, ROOF_LO);
  put(d, 50, 51, 363);
  eq([...m.findHouseRoof(readOf(d), 50.5, 53.5).cells], [K(50, 50)], '门 363 在 2 格内、内侧邻格是屋顶 ⇒ 淡');
  const e: Grid = new Map();
  put(e, 50, 50, 351); put(e, 51, 50, 101); put(e, 52, 50, 750);
  eq([...m.findHouseRoof(readOf(e), 50.5, 50.5).cells], [], '墙 / 树 / 纪念碑不是屋顶,不触发');
});

test('FND420-10 泛洪上限与读格上界:恰 100 格的屋顶淡整座、101 格整座放弃;窗口全是门 + 巨大屋顶场的最坏情形不超过 525 且整座放弃', () => {
  const m = need();
  const strip100: Grid = new Map();
  for (let x = 0; x < 100; x += 1) put(strip100, x, 5, ROOF_LO);
  const s100 = m.findHouseRoof(readOf(strip100), 50.5, 5.5);
  eq(s100.cells.length, 100, '恰 100 格:淡整座');
  eq([...s100.cells], Array.from({ length: 100 }, (_, i) => K(i, 5)), '100 格升序');
  ok(s100.reads <= m.HOUSE_ROOF_MAX_READS, `读格数 ${s100.reads} 超上界`);
  const strip101: Grid = new Map();
  for (let x = 0; x < 101; x += 1) put(strip101, x, 5, ROOF_LO);
  const s101 = m.findHouseRoof(readOf(strip101), 50.5, 5.5);
  eq([...s101.cells], [], '101 格:超上限整座放弃,不淡');
  ok(s101.reads <= m.HOUSE_ROOF_MAX_READS, `读格数 ${s101.reads} 超上界`);
  /* 最坏形:窗口 5×5 全是门(没有占地种子,每个门都要读 4 邻),外面是 50×50 的屋顶场(远超 100 格) */
  const worst: Grid = new Map();
  for (let y = 0; y < 50; y += 1) for (let x = 0; x < 50; x += 1) put(worst, x, y, ROOF_LO);
  for (let y = 22; y <= 26; y += 1) for (let x = 22; x <= 26; x += 1) put(worst, x, y, DOOR_LO);
  const sw = m.findHouseRoof(readOf(worst), 24.5, 24.5);
  eq([...sw.cells], [], '屋顶场远超 100 格:整座放弃');
  console.log(`[420 读数] 最坏形读格数 ${sw.reads}(上界 ${MAX_READS});100 格带 ${s100.reads};101 格带 ${s101.reads}`);
  ok(sw.reads <= MAX_READS && sw.reads > 150, `最坏形读格数 ${sw.reads} 应在 (150, ${MAX_READS}] 内(泛洪真的跑过且没超上界)`);
});

/* ───────────────────────── 7 淡入淡出驱动 ───────────────────────── */

const scanOf = (cells: readonly number[]): { cells: readonly number[]; reads: number } => ({ cells, reads: 0 });
const A_CELLS = [K(10, 11), K(11, 11), K(12, 11)];
const B_CELLS = [K(30, 11), K(31, 11)];
const smooth = (t: number): number => t * t * (3 - 2 * t);
const alphaAt = (progress: number): number => 1 - (1 - MIN_ALPHA) * smooth(progress);

test('FND420-11 淡出时长走 ROOF_FADE_SEC:开始 alpha=1;0.11 s ⇒ 0.575;0.22 s ⇒ 0.15;之后不再变(版本号不涨);非该座的格恒为 1', () => {
  const m = need();
  const f = m.createHouseRoofFader();
  f.step(scanOf([]), 1 / 60);
  eq(f.version, 0, '没有任何房子在淡:版本号 0');
  eq(f.alphaOf(A_CELLS[0]!), 1, '初始 alpha=1');
  eq(f.snapshot().houses, 0, '没有房子在动');
  f.step(scanOf(A_CELLS), FADE_SEC / 2);
  near(f.alphaOf(A_CELLS[1]!), alphaAt(0.5), 1e-9, '半程 alpha = 1 − 0.85 × smoothstep(0.5) = 0.575');
  eq(f.alphaOf(B_CELLS[0]!), 1, '别座的格不受影响');
  ok(f.version > 0, '半程版本号涨过');
  f.step(scanOf(A_CELLS), FADE_SEC / 2);
  near(f.alphaOf(A_CELLS[0]!), MIN_ALPHA, 1e-9, '满程淡到 ROOF_MIN_ALPHA 0.15');
  const v = f.version;
  for (let i = 0; i < 30; i += 1) f.step(scanOf(A_CELLS), 1 / 60);
  eq(f.version, v, '淡完后继续站着:版本号不再涨(boot.ts 据此不重写顶点色)');
  near(f.alphaOf(A_CELLS[2]!), MIN_ALPHA, 1e-9, '淡完后保持 0.15');
  eq(f.snapshot().activeId, A_CELLS[0], 'activeId = 这座的稳定身份');
  /* 走开:半程回到 0.575,满程恢复 1 且条目移除 */
  f.step(scanOf([]), FADE_SEC / 2);
  near(f.alphaOf(A_CELLS[0]!), alphaAt(0.5), 1e-9, '离开半程 alpha = 0.575');
  eq(f.snapshot().activeId, -1, '没有淡出目标 ⇒ activeId = -1');
  f.step(scanOf([]), FADE_SEC / 2);
  eq(f.alphaOf(A_CELLS[0]!), 1, '离开满程恢复 1');
  eq(f.snapshot().houses, 0, '完全恢复的房子从表里移除');
  eq(f.snapshot().minAlpha, 1, '没有房子在动时 minAlpha = 1');
});

test('FND420-12 不闪:不规则帧间隔下 alpha 单调、不低于 0.15、恰在 0.22 s 到底;每帧变化量有上界;门口来回抖动(每帧换目标)也不跳变', () => {
  const m = need();
  const dts = [1 / 60, 1 / 30, 1 / 144, 0.004, 1 / 60, 0.05, 1 / 90];
  const f = m.createHouseRoofFader();
  let t = 0;
  let prev = 1;
  for (let i = 0; i < 80; i += 1) {
    const dt = dts[i % dts.length]!;
    f.step(scanOf(A_CELLS), dt);
    t += dt;
    const a = f.alphaOf(A_CELLS[0]!);
    ok(a <= prev + 1e-12, `第 ${i} 帧 alpha 回升:${prev} → ${a}`);
    ok(a >= MIN_ALPHA - 1e-12, `第 ${i} 帧 alpha 低于 0.15:${a}`);
    if (t <= 0.2) ok(a > MIN_ALPHA + 1e-4, `${t.toFixed(3)} s 时就到底了:${a}`);
    if (t >= FADE_SEC + 1e-6) near(a, MIN_ALPHA, 1e-6, `${t.toFixed(3)} s 应已到底`);
    prev = a;
  }
  const g = m.createHouseRoofFader();
  let last = 1;
  let maxStep = 0;
  for (let i = 0; i < 200; i += 1) {
    g.step(scanOf(i % 2 === 0 ? A_CELLS : []), 1 / 60);
    const a = g.alphaOf(A_CELLS[0]!);
    maxStep = Math.max(maxStep, Math.abs(a - last));
    last = a;
  }
  ok(maxStep <= 0.1, `60 Hz 下单帧 alpha 变化 ${maxStep} 超过 0.1(平滑阶跃最大斜率 1.5 × 单帧进度 1/13.2 × 0.85 ≈ 0.097)`);
});

test('FND420-13 从 A 房走到 B 房:旧淡回与新淡出同时进行,各自一份进度;A 回满后移除;minAlpha 取最低', () => {
  const m = need();
  const f = m.createHouseRoofFader();
  f.step(scanOf(A_CELLS), FADE_SEC);
  near(f.alphaOf(A_CELLS[0]!), MIN_ALPHA, 1e-9, 'A 先淡到底');
  f.step(scanOf(B_CELLS), FADE_SEC / 2);
  near(f.alphaOf(A_CELLS[0]!), alphaAt(0.5), 1e-9, 'A 回升到半程 0.575');
  near(f.alphaOf(B_CELLS[0]!), alphaAt(0.5), 1e-9, 'B 同时淡到半程 0.575');
  eq(f.snapshot().houses, 2, '两座同时在动');
  eq(f.snapshot().activeId, B_CELLS[0], '现在的目标是 B');
  f.step(scanOf(B_CELLS), FADE_SEC / 2);
  eq(f.alphaOf(A_CELLS[0]!), 1, 'A 恢复满');
  near(f.alphaOf(B_CELLS[1]!), MIN_ALPHA, 1e-9, 'B 淡到底');
  eq(f.snapshot().houses, 1, 'A 已移除,只剩 B');
  near(f.snapshot().minAlpha, MIN_ALPHA, 1e-9, 'minAlpha = B 的 0.15');
});

test('FND420-14 真世界走一遍:从门前 5 格走到门前 1 格、停住、再走开 ⇒ 屋顶 alpha 1 → 0.15 → 1,这座的每一格同步变,别座恒为 1', () => {
  const m = need();
  const h = REF[0]!;
  const other = REF[1]!;
  const d = h.doors[0]!;
  const f = m.createHouseRoofFader();
  const run = (px: number, py: number, frames: number): void => {
    for (let i = 0; i < frames; i += 1) f.step(scanAt(m, px, py), 1 / 60);
  };
  run(d.x + d.dx * 5, d.y + d.dy * 5, 30);
  eq(f.alphaOf(h.keys[0]!), 1, '门前 5 格:屋顶不透明');
  eq(f.version, 0, '门前 5 格:没有任何淡出在发生');
  run(d.x + d.dx * 1, d.y + d.dy * 1, 30);
  for (const k of h.keys) near(f.alphaOf(k), MIN_ALPHA, 1e-9, `站在门前:这座的格 ${k} 都淡到 0.15`);
  for (const k of other.keys) eq(f.alphaOf(k), 1, '另一座房子不受影响');
  run(d.x + d.dx * 5, d.y + d.dy * 5, 30);
  for (const k of h.keys) eq(f.alphaOf(k), 1, `走开后格 ${k} 恢复 1`);
  eq(f.snapshot().houses, 0, '走开后表清空');
});

/* ───────────────────────── 8 屋顶几何 ───────────────────────── */

/** 真世界里有屋顶的第一个块,以及一个没有屋顶的块。 */
const chunkInput = (ck: string): ChunkInput => {
  const [cx, cy] = ck.split(',').map(Number) as [number, number];
  return { key: ck, cx, cy, tiles: TABLE.get(ck)! };
};
const roofCellsIn = (tiles: ArrayLike<number>): number[] => {
  const out: number[] = [];
  for (let i = 0; i < 256; i += 1) { const o = objOfTile(tiles[i] ?? 0); if (o >= ROOF_LO && o <= ROOF_HI) out.push(i); }
  return out;
};
const ROOF_CHUNK_KEY = [...TABLE.keys()].find((k) => roofCellsIn(TABLE.get(k)!).length > 0)!;
const NO_ROOF_CHUNK_KEY = [...TABLE.keys()].find((k) => roofCellsIn(TABLE.get(k)!).length === 0)!;

test('FND420-15 墙 / 屋顶分离:屋顶块只留 372..376、墙块去掉它们、两者逐格互补;没有屋顶的块原样返回(不拷贝)', () => {
  const m = need();
  const c = chunkInput(ROOF_CHUNK_KEY);
  const sp = m.splitHouseRoofChunk(c);
  ok(sp.roofs !== null, `块 ${ROOF_CHUNK_KEY} 有屋顶,应分出屋顶块`);
  const roofIdx = new Set(roofCellsIn(c.tiles));
  for (let i = 0; i < 256; i += 1) {
    const v = c.tiles[i]!;
    if (roofIdx.has(i)) {
      eq([sp.roofs!.tiles[i], sp.walls.tiles[i]], [v, 0], `格 ${i} 是屋顶:只在屋顶块里`);
    } else {
      eq([sp.roofs!.tiles[i], sp.walls.tiles[i]], [0, v], `格 ${i} 不是屋顶:只在墙块里(含烟囱 384)`);
    }
  }
  eq([sp.roofs!.key, sp.roofs!.cx, sp.roofs!.cy], [c.key, c.cx, c.cy], '屋顶块保留块坐标');
  eq([sp.walls.key, sp.walls.cx, sp.walls.cy], [c.key, c.cx, c.cy], '墙块保留块坐标');
  const plain = chunkInput(NO_ROOF_CHUNK_KEY);
  const sp2 = m.splitHouseRoofChunk(plain);
  ok(sp2.walls === plain && sp2.roofs === null, '没有屋顶的块:walls 就是原块本身、roofs 为 null(绝大多数块不分配)');
  /* 原件不被改写 */
  eq(roofCellsIn(c.tiles).length, roofIdx.size, '拆分不改写块表里的原数据');
});

test('FND420-16 屋顶皮肤:RGBA 顶点色(alpha 初值 1)、每面所属格落在自己的方块内、每个屋顶格至少有顶面;写 alpha 只动所属面的 4 个顶点,第二次相同写入不算变化', () => {
  const m = need();
  const c = chunkInput(ROOF_CHUNK_KEY);
  const roofs = m.splitHouseRoofChunk(c).roofs!;
  const skin = m.planHouseRoofSkin(roofs);
  const ref = planBuildingBoxes(roofs);
  eq(skin.faceCount, ref.faceCount, '面数与 planBuildingBoxes 一致(零改动复用)');
  eq(skin.colors.length, skin.faceCount * 16, 'RGBA:每面 4 顶点 × 4 分量');
  for (let i = 0; i < skin.faceCount * 4; i += 1) {
    eq([skin.colors[i * 4], skin.colors[i * 4 + 1], skin.colors[i * 4 + 2]], [ref.colors[i * 3], ref.colors[i * 3 + 1], ref.colors[i * 3 + 2]], `顶点 ${i} 的 RGB 与原盒子同`);
    eq(skin.colors[i * 4 + 3], 1, `顶点 ${i} 初始 alpha = 1`);
  }
  const roofKeys = new Set(roofCellsIn(c.tiles).map((i) => K(c.cx * 16 + (i % 16), c.cy * 16 + Math.floor(i / 16))));
  const tops = new Set<number>();
  for (let f = 0; f < skin.faceCount; f += 1) {
    const key = skin.faceCells[f]!;
    ok(roofKeys.has(key), `面 ${f} 所属格 ${key} 不是这块的屋顶格`);
    const cellX = key % KEY_STRIDE;
    const cellY = (key - cellX) / KEY_STRIDE;
    for (let k = 0; k < 4; k += 1) {
      const vx = skin.positions[f * 12 + k * 3]!;
      const vy = skin.positions[f * 12 + k * 3 + 1]!;
      ok(vx >= cellX - 1e-6 && vx <= cellX + 1 + 1e-6 && vy >= cellY - 1e-6 && vy <= cellY + 1 + 1e-6, `面 ${f} 顶点 ${k} (${vx},${vy}) 不在所属格 (${cellX},${cellY}) 的方块内`);
    }
    if (skin.normals[f * 12 + 2] === 1) tops.add(key);
  }
  eq(tops.size, roofKeys.size, '每个屋顶格恰有顶面');
  /* 写 alpha:只把第一座的格写成 0.575 */
  const target = [...roofKeys][0]!;
  const r1 = m.applyHouseRoofAlpha(skin.colors, skin.faceCells, (k) => (k === target ? 0.575 : 1));
  ok(r1.changed && r1.faded, '有格 < 1 ⇒ changed 与 faded 都为真');
  for (let f = 0; f < skin.faceCount; f += 1) {
    const want = Math.fround(skin.faceCells[f] === target ? 0.575 : 1);
    for (let k = 0; k < 4; k += 1) eq(skin.colors[(f * 4 + k) * 4 + 3], want, `面 ${f} 顶点 ${k} alpha`);
  }
  const r2 = m.applyHouseRoofAlpha(skin.colors, skin.faceCells, (k) => (k === target ? 0.575 : 1));
  ok(!r2.changed && r2.faded, '相同写入第二次:不算变化(不重传 GPU),仍是 faded');
  const r3 = m.applyHouseRoofAlpha(skin.colors, skin.faceCells, () => 1);
  ok(r3.changed && !r3.faded, '全部恢复 1:changed 为真、faded 为假(boot.ts 据此换回不透明材质)');
});

/* ───────────────────────── 9 源码文本 ───────────────────────── */

/** 读不到(基线上没有这个文件)按空串:顶层不抛,下面各条判据各自红,而不是整个套件崩。 */
const FADE_SRC = ((): string => {
  try {
    return src('client/src/stage/roof_fade.ts');
  } catch {
    return '';
  }
})();
const FADE_CODE = strip(FADE_SRC);
const bootCode = (): string => strip(src('client/src/three/boot.ts'));
const betweenOf = (hay: string, a: string, b: string): string => {
  const i = hay.indexOf(a);
  const j = i < 0 ? -1 : hay.indexOf(b, i + a.length);
  return j > i ? hay.slice(i, j) : '';
};

test('FND420-17 模块只依赖 shared + stage、零 DOM / three / 时钟 / 随机;不是人造 demo 掩码(没有 64 宽常量、没有 ROOF_ORIGIN、不读 demo_world)', () => {
  const imports = [...FADE_CODE.matchAll(/from\s+'([^']+)'/g)].map((x) => x[1]!).sort();
  eq(imports, ['../../../shared/types/tile.ts', './building_boxes.ts', './roof_transparency.ts', './tile_mesh.ts'], '只许这四个 import(244 边表不新增边)');
  for (const bad of ["from 'three'", 'document.', 'window.', 'Date.now', 'performance.now', 'Math.random', 'requestAnimationFrame', 'server/']) {
    ok(!FADE_CODE.includes(bad), `roof_fade.ts 不许出现 ${bad}`);
  }
  for (const bad of ['WORLD_CELLS', 'demo_world', 'ROOF_ORIGIN', 'ROOF_HALF', 'roof_plane', 'buildRoofMask', 'labelRoofComponents', 'componentAt']) {
    ok(!FADE_CODE.includes(bad), `roof_fade.ts 不许出现旧 demo 链路的 ${bad}`);
  }
  ok(/export function houseRoofTileAt\(table: HouseRoofTable/.test(FADE_CODE), '读格走块表(真世界数据),不是本地拷贝');
  ok(FADE_CODE.includes('advanceFade(') && FADE_CODE.includes('fadeAlpha('), '淡入淡出复用 roof_transparency 的唯一公式源');
  for (const name of ['updateRoof', 'roofFades', 'roofActive', 'roofVersion', 'roofOpacity', 'roofAlphaOf', 'roofVertexCount', 'roofMesh', 'roofMask']) {
    ok(!FADE_CODE.includes(name) && !bootCode().includes(name), `新实现不许与 308 摘除清单撞名:${name}`);
  }
});

test('FND420-18 boot.ts 接线(一):导入、屋顶 mesh 的两份材质(不透明 / 透明且不写深度)、addBuildingMesh 把屋顶分出去、removeBuildingMesh 一并释放', () => {
  const code = bootCode();
  eq(count(code, "from '../stage/roof_fade.ts'"), 1, 'roof_fade 只导入一处');
  for (const n of ['applyHouseRoofAlpha', 'createHouseRoofFader', 'findHouseRoof', 'houseRoofTileAt', 'planHouseRoofSkin', 'splitHouseRoofChunk']) {
    ok(new RegExp(`import \\{[^}]*\\b${n}\\b[^}]*\\} from '../stage/roof_fade.ts'`).test(code), `boot.ts 要导入 ${n}`);
  }
  eq(count(code, 'const houseRoofFader = createHouseRoofFader();'), 1, '驱动只建一份(默认时长 = ROOF_FADE_SEC)');
  ok(/const houseRoofFadeMat = new THREE\.MeshLambertMaterial\(\{ vertexColors: true, transparent: true, depthWrite: false \}\);/.test(code),
    '淡出时的材质必须 transparent 且 depthWrite:false(否则半透明屋顶写深度,会遮没后面的玩家与立牌)');
  ok(/const houseRoofOpaqueMat = new THREE\.MeshLambertMaterial\(\{ vertexColors: true \}\);/.test(code), '完全不透明时用不透明材质(与淡出前同一画面同一性能)');
  const add = betweenOf(code, 'const addBuildingMesh = (chunk: ChunkInput): void => {', 'const removeBuildingMesh = ');
  ok(add !== '', 'addBuildingMesh 锚点失效');
  ok(add.includes('const split = splitHouseRoofChunk(chunk);'), 'addBuildingMesh 先把块拆成墙 / 屋顶');
  ok(add.includes('planBuildingBoxes(split.walls)'), '墙盒子只用去掉屋顶的墙块');
  ok(!add.includes('planBuildingBoxes(chunk)'), '不许再对整块(含屋顶)出盒子,否则屋顶仍随墙不透明');
  ok(/if \(split\.roofs !== null\) addHouseRoofSkin\(split\.roofs\);/.test(add), '有屋顶的块才建屋顶皮肤');
  const addSkin = betweenOf(code, 'const addHouseRoofSkin = ', 'const removeHouseRoofSkin = ');
  ok(addSkin.includes('planHouseRoofSkin(') && addSkin.includes('applyHouseRoofAlpha(skin.colors, skin.faceCells, (k) => houseRoofFader.alphaOf(k))') && /itemSize|BufferAttribute\(skin\.colors, 4\)/.test(addSkin),
    '新建屋顶皮肤时按驱动当前 alpha 上色(重建块不闪回不透明),颜色属性 itemSize = 4');
  const rm = betweenOf(code, 'const removeBuildingMesh = (key: string): void => {', 'const addTerrainMesh = ');
  ok(rm.includes('removeHouseRoofSkin(key)'), 'removeBuildingMesh 一并摘掉这块的屋顶皮肤');
  const rmSkin = betweenOf(code, 'const removeHouseRoofSkin = ', 'const paintHouseRoofs = ');
  ok(rmSkin.includes('geometry.dispose()') && rmSkin.includes('houseRoofSkins.delete(key)') && rmSkin.includes('scene.remove('), '摘屋顶皮肤要 remove + dispose 几何 + 删表项(GPU 内存不泄漏)');
});

test('FND420-19 boot.ts 接线(二):每帧用「权威玩家格」读「块表」推进驱动,再把结果写进屋顶皮肤;位置在 endSpriteFx 之前、渲染之前,名牌段不动', () => {
  const code = bootCode();
  const TICK_STEP = 'houseRoofFader.step(findHouseRoof((x, y) => houseRoofTileAt(bpTable, x, y), playerGx, playerGy), frameDtSec);';
  eq(count(code, TICK_STEP), 1, '每帧推进驱动:输入 = 权威玩家格 playerGx / playerGy(不是相机 pan)、读口 = 块表 bpTable、dt = frameDtSec');
  eq(count(code, 'findHouseRoof('), 1, '每帧只扫一次');
  eq(count(code, 'houseRoofFader.step('), 1, '每帧只推进一次');
  eq(count(code, 'paintHouseRoofs();'), 1, '每帧只写一次');
  const iTick = code.indexOf('const tick = (now: number): void => {');
  const iStep = code.indexOf(TICK_STEP);
  const iPaint = code.indexOf('paintHouseRoofs();');
  const iEnd = code.indexOf('endSpriteFx();', iStep);
  const iRender = code.indexOf('renderer.render(scene, camera);', iStep);
  ok(iTick > 0 && iStep > iTick, '推进写在 tick 里');
  ok(iPaint > iStep && /houseRoofFader\.step\([^;]*\);\s*paintHouseRoofs\(\);/.test(code), '推进之后紧接着写皮肤');
  ok(iEnd > iPaint && iRender > iEnd, '都在 endSpriteFx() 与 renderer.render 之前(屋顶晚一帧才画出来就是闪)');
  ok(/endSpriteFx\(\);\s*syncTerrainCamera\(mat, camera\);\s*updateNameplates\(\);\s*renderer\.render\(scene, camera\);/.test(code),
    '214 钉的「收尾 → 地形相机 → 名牌 → 渲染」四句仍紧挨(名牌段一字不碰)');
  eq(count(code, 'updateNameplates();'), 1, '名牌只调一次');
  const paint = betweenOf(code, 'const paintHouseRoofs = (): void => {', 'const addBuildingMesh = ');
  ok(paint !== '', 'paintHouseRoofs 锚点失效');
  ok(/if \(houseRoofFader\.version === houseRoofShownVersion\) return;/.test(paint), '版本号没变就不碰顶点色');
  ok(paint.includes('houseRoofShownVersion = houseRoofFader.version;'), '写完记下版本号');
  ok(paint.includes('applyHouseRoofAlpha(') && /\.needsUpdate = true/.test(paint), '变了才标记 needsUpdate');
  ok(/\.material = r\.faded \? houseRoofFadeMat : houseRoofOpaqueMat/.test(paint), '有淡出用透明材质、全恢复换回不透明材质');
  eq(count(code, 'applyHouseRoofAlpha('), 2, 'applyHouseRoofAlpha 两处:每帧写 + 新建皮肤时初始化');
});

test('FND420-20 占地种子永远压过门前种子:站在 A 屋顶旁(占地,距 1),同时 B 的门也在距 1、且 B 的屋顶格键更小 ⇒ 仍只淡 A(两类种子不同台比较)', () => {
  const m = need();
  const g: Grid = new Map();
  put(g, 21, 20, ROOF_LO);   /* A:单格屋顶,在玩家 (20,20) 右边、距 1 ⇒ 占地种子 */
  put(g, 19, 19, DOOR_LO);   /* B 的门:玩家左上、距 1 */
  put(g, 19, 18, ROOF_LO);   /* B 的屋顶(门的上邻格):距玩家 2,不是占地种子;格键 18×65536+19 < A 的 20×65536+21 */
  eq([...m.findHouseRoof(readOf(g), 20.5, 20.5).cells], [K(21, 20)], '占地种子 A 赢:B 的门再近、屋顶格键再小也不抢');
  /* 对照:拿掉 A 只剩 B 的门前种子 ⇒ 淡 B(证明这套夹具里 B 本身能触发,不是「B 根本不触发」的假绿) */
  g.delete(K(21, 20));
  eq([...m.findHouseRoof(readOf(g), 20.5, 20.5).cells], [K(19, 18)], '对照:没有 A 时,B 的门前触发淡 B');
});

/* ───────────────────────── 9 拆分前后的面:按「质心 + 法线」签名对拍 ───────────────────────── */

interface FacePlan { faceCount: number; positions: Float32Array; normals: Float32Array }

/** 一个面 = 四顶点质心(保留 3 位)+ 法线;同签名按出现次数计。参照物 `planBuildingBoxes` 是拆分之前就有、本车道没改的模块。 */
function faceSigs(b: FacePlan, into: Map<string, number>): void {
  const p = b.positions;
  const n = b.normals;
  for (let f = 0; f < b.faceCount; f += 1) {
    const o = f * 12;
    const mx = (p[o]! + p[o + 3]! + p[o + 6]! + p[o + 9]!) / 4;
    const my = (p[o + 1]! + p[o + 4]! + p[o + 7]! + p[o + 10]!) / 4;
    const mz = (p[o + 2]! + p[o + 5]! + p[o + 8]! + p[o + 11]!) / 4;
    const k = `${mx.toFixed(3)},${my.toFixed(3)},${mz.toFixed(3)}|${n[o]!},${n[o + 1]!},${n[o + 2]!}`;
    into.set(k, (into.get(k) ?? 0) + 1);
  }
}

interface SplitDiff {
  chunks: number;
  before: number;
  after: number;
  extra: number;
  missing: number;
  extraByNormal: Map<string, number>;
  missingByNormal: Map<string, number>;
}

const tally = (m: Map<string, number>): string => [...m.keys()].sort().map((k) => `${k}×${m.get(k)!}`).join(' ');

/** 对每个含屋顶格的块,比较「整块一次出盒子」与「墙块 + 屋顶块各出一次」的面签名多重集。 */
function splitDiff(chunks: ChunkInput[]): SplitDiff {
  const m = need();
  const d: SplitDiff = { chunks: 0, before: 0, after: 0, extra: 0, missing: 0, extraByNormal: new Map(), missingByNormal: new Map() };
  for (const c of chunks) {
    if (roofCellsIn(c.tiles).length === 0) continue;
    d.chunks += 1;
    const whole = planBuildingBoxes(c);
    const sp = m.splitHouseRoofChunk(c);
    const walls = planBuildingBoxes(sp.walls);
    const roofs = sp.roofs === null ? null : planBuildingBoxes(sp.roofs);
    d.before += whole.faceCount;
    d.after += walls.faceCount + (roofs === null ? 0 : roofs.faceCount);
    const sw = new Map<string, number>();
    faceSigs(whole, sw);
    const sa = new Map<string, number>();
    faceSigs(walls, sa);
    if (roofs !== null) faceSigs(roofs, sa);
    for (const [k, cnt] of sa) {
      const more = cnt - (sw.get(k) ?? 0);
      if (more <= 0) continue;
      d.extra += more;
      const nm = k.split('|')[1]!;
      d.extraByNormal.set(nm, (d.extraByNormal.get(nm) ?? 0) + more);
    }
    for (const [k, cnt] of sw) {
      const less = cnt - (sa.get(k) ?? 0);
      if (less <= 0) continue;
      d.missing += less;
      const nm = k.split('|')[1]!;
      d.missingByNormal.set(nm, (d.missingByNormal.get(nm) ?? 0) + less);
    }
  }
  return d;
}

test('FND420-21 拆分只多出「墙朝屋顶的水平侧面」、不丢面、不多顶面:设计图 192(2 块 202→220 面,+18)与主世界 512(16 块 820→952 面,+132),期望值写字面量', () => {
  const w = splitDiff([...TABLE.keys()].map((k) => chunkInput(k)));
  const dz = splitDiff(buildDesignChunks());
  console.log(`[420 读数] 主世界 512:含屋顶块 ${w.chunks};面 ${w.before}→${w.after};多出 ${w.extra}(${tally(w.extraByNormal)});少掉 ${w.missing}`);
  console.log(`[420 读数] 设计图 192:含屋顶块 ${dz.chunks};面 ${dz.before}→${dz.after};多出 ${dz.extra}(${tally(dz.extraByNormal)});少掉 ${dz.missing}`);

  eq(w.chunks, 16, '主世界含屋顶格(372..376)的块 16 个');
  eq(w.before, 820, '主世界:拆分前整块出盒子共 820 面');
  eq(w.after, 952, '主世界:拆分后墙块 + 屋顶块共 952 面');
  eq(w.missing, 0, '主世界:少掉的面 = 0(含顶面,一张都不丢)');
  eq(tally(w.missingByNormal), '', '主世界:少掉的面按法线分类为空');
  ok([...w.extraByNormal.keys()].every((nm) => nm.split(',')[2] === '0'), '主世界:多出的面法线 nz 恒为 0(没有顶面多出)');
  eq(w.extra, 132, '主世界:多出的面 = 132');
  eq(tally(w.extraByNormal), '-1,0,0×17 0,-1,0×45 0,1,0×38 1,0,0×32', '主世界:多出的 132 面全是水平侧面,按法线 17 / 45 / 38 / 32');

  eq(dz.chunks, 2, '设计图 192 含屋顶格的块 2 个');
  eq(dz.before, 202, '设计图:拆分前共 202 面');
  eq(dz.after, 220, '设计图:拆分后共 220 面');
  eq(dz.missing, 0, '设计图:少掉的面 = 0');
  ok([...dz.extraByNormal.keys()].every((nm) => nm.split(',')[2] === '0'), '设计图:多出的面法线 nz 恒为 0');
  eq(dz.extra, 18, '设计图:多出的面 = 18');
  eq(tally(dz.extraByNormal), '-1,0,0×6 0,1,0×6 1,0,0×6', '设计图:多出的 18 面全是水平侧面,按法线 6 / 6 / 6');
});

report('WS-FND-420');

/**
 * WS-FND-420 · G24 屋顶透明(真功能)—— 纯逻辑层:只依赖 shared 与 stage 内模块,零 DOM、零 three。
 *
 * ## 玩家屏幕上多了什么
 * 走到主世界房子门前(或站到房子占地上)时,**这一座**房子的屋顶淡出到 `ROOF_MIN_ALPHA`,能看见屋内的墙与地面;
 * 走开后屋顶淡回不透明。相邻的别的房子不跟着淡。
 *
 * ## 为什么触发条件是「门前 / 占地」,而不是「在屋内」
 * `shared/world/passable.ts` 把门 363..371 与屋顶格 372..376 都列为实心,房子内圈全是屋顶格、没有可走的地板:
 * 玩家物理上进不了任何一座街景房。能走到的「走进房子」只有两种:站到门前(门在窗口内,门的内侧邻格是屋顶),
 * 以及被传送到占地上(取证服 tp、将来开放可走门之后的真屋内)。两种都落在同一个判据上,开放可走门后无需再改本模块。
 *
 * ## 判屋内不能复用 `roof_transparency.ts` 的 `componentAt`
 * 它不查 `x >= width`,x 越界会折回下一行(G24 ④ 误触的来源);`buildRoofMask` 又是全图 O(w·h) 一次建。
 * 本模块按窗口读格、只对种子所在的一座房子做有上限的泛洪,每帧开销与世界大小无关(见 `HOUSE_ROOF_MAX_READS`)。
 * 淡入淡出的推进与 alpha 公式仍复用 `roof_transparency.ts`(`advanceFade` / `fadeAlpha`,全模块唯一公式源)。
 *
 * ## 每帧最坏读格数上界(`HOUSE_ROOF_MAX_READS` = 525)
 * - 窗口扫描:玩家格周围 Chebyshev 半径 2 的 5×5 = 25 次;
 * - 门的内侧邻格:窗口内最多 25 个门格 × 4 邻 = 100 次;
 * - 泛洪:屋顶格数上限 `HOUSE_ROOF_MAX_CELLS` = 100,每格最多读 4 邻 = 400 次;超限整座放弃。
 * 远离房子时只有窗口那 25 次。
 *
 * ## 块没到(`read` 返回 undefined)
 * 窗口里未到的格当作「不是屋顶」;泛洪撞到未到的格 ⇒ 整座按「不淡」。宁可不淡,也不淡出半座房子。
 *
 * ## 屋顶几何
 * 墙与屋顶原先在同一个 mesh、同一个材质里,只改 opacity 会把墙一起淡掉。这里零改动复用 `planBuildingBoxes`,
 * 喂它两份滤过的块(墙块去掉屋顶格、屋顶块只留屋顶格),屋顶那份带 RGBA 顶点色,逐面记所属格,
 * 一块里多座房子可各淡各的,不需要跨块的房子身份。烟囱 384 不是盒子(仍是立牌),不在这里。
 */

import { CHUNK_SIZE, OBJ_MASK, OBJ_SHIFT } from '../../../shared/types/tile.ts';
import { BUILDING_OBJ_MAX, ROOF_OBJ_MIN, planBuildingBoxes } from './building_boxes.ts';
import { advanceFade, fadeAlpha, ROOF_FADE_SEC, ROOF_ITEM_IDS, type RoofFadeState } from './roof_transparency.ts';
import type { ChunkInput } from './tile_mesh.ts';

/* ───────────────────────────── 常量 ───────────────────────────── */

/** 站在屋顶格(占地)上或贴着它(Chebyshev ≤ 此值)⇒ 算「在这座房子上」。 */
export const HOUSE_ROOF_FOOT_REACH = 1;
/** 门格在 Chebyshev ≤ 此值内 ⇒ 算「在门前」,该门内侧的屋顶随之淡出。 */
export const HOUSE_ROOF_DOOR_REACH = 2;
/** 门号段:与服务端 `build/autotile.ts#isDoor`(363..369)同口径;客户端 / shared 没有这个判据,不能 import 服务端。 */
export const HOUSE_ROOF_DOOR_MIN = 363;
export const HOUSE_ROOF_DOOR_MAX = 369;
/** 一座房子的屋顶格数上限(主世界最大一座 28 格;与服务端 `DEFAULT_MAX_AREA` 同量级)。超限整座放弃,防止泛洪失控。 */
export const HOUSE_ROOF_MAX_CELLS = 100;
/** 格键 = y * 此值 + x(世界边长 ≤ 1024,远小于 65536;y * 65536 仍在 int32 内)。 */
export const HOUSE_ROOF_KEY_STRIDE = 65536;

/** 窗口半径取「占地」与「门前」两个触达距离的较大者。 */
const WINDOW_R = Math.max(HOUSE_ROOF_FOOT_REACH, HOUSE_ROOF_DOOR_REACH);
const WINDOW_CELLS = (2 * WINDOW_R + 1) * (2 * WINDOW_R + 1);
/** 每帧最坏读格数,构成见文件头。 */
export const HOUSE_ROOF_MAX_READS = WINDOW_CELLS + 4 * WINDOW_CELLS + 4 * HOUSE_ROOF_MAX_CELLS;

/** 屋顶成员:372..376 加烟囱 384(与 `roof_transparency.ts` 同一份号段,不另抄一份)。 */
const MEMBER_OBJS: ReadonlySet<number> = new Set(ROOF_ITEM_IDS);
const NEIGHBOR_DX: readonly number[] = [0, 1, 0, -1];
const NEIGHBOR_DY: readonly number[] = [-1, 0, 1, 0];

/* ───────────────────────────── 读口 ───────────────────────────── */

/** 格读口:返回这一格的 32 位单元值;这一格所在的块还没到 ⇒ `undefined`(与「到了但是空格 = 0」要区分)。 */
export type HouseRoofRead = (gx: number, gy: number) => number | undefined;

/** 块表:`"cx,cy"` → 该块 256 格(与 `blueprint_tiles.ts` 的块表同一张表、同一个键口径)。 */
export type HouseRoofTable = ReadonlyMap<string, ArrayLike<number>>;

/**
 * 从块表取一格的整格值;块没到 ⇒ `undefined`。
 * 不复用 `blueprintTileAt`:它缺块与「别的海拔层」都返回 0,分不出「块没到」;屋顶判定又必须区分这两件事。
 * 取格算法与它一致(`floor` 取格,块 = `floor(坐标 / 16)`)。块字节不足 256 时按空气(0),与 `planBuildingBoxes` 一致。
 */
export function houseRoofTileAt(table: HouseRoofTable, gx: number, gy: number): number | undefined {
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return undefined;
  const x = Math.floor(gx);
  const y = Math.floor(gy);
  const cx = Math.floor(x / CHUNK_SIZE);
  const cy = Math.floor(y / CHUNK_SIZE);
  const tiles = table.get(`${cx},${cy}`);
  if (tiles === undefined) return undefined;
  return tiles[(y - cy * CHUNK_SIZE) * CHUNK_SIZE + (x - cx * CHUNK_SIZE)] ?? 0;
}

/** 格键(整数,可排序)。 */
export function houseRoofKey(x: number, y: number): number {
  return y * HOUSE_ROOF_KEY_STRIDE + x;
}

/** 单元值里的 obj 号(不走 `unpackTile`:每帧热路径,不为一个字段分配整个对象)。 */
function objOf(v: number): number {
  return (v & OBJ_MASK) >>> OBJ_SHIFT;
}

/* ───────────────────────────── 判「在哪座房子」 ───────────────────────────── */

export interface HouseRoofScan {
  /** 应淡出的那一座房子的屋顶格键(升序,`cells[0]` 就是这座房子的稳定身份);没有 ⇒ 空。 */
  readonly cells: readonly number[];
  /** 本次扫描对 `read` 的调用次数(判据拿它对 `HOUSE_ROOF_MAX_READS` 的上界)。 */
  readonly reads: number;
}

const NO_CELLS: readonly number[] = Object.freeze([]);

/**
 * 种子:取离玩家近者,再并列取格键小者。
 * 占地种子永远优先于门前种子,这一点不靠比较保证,而是靠 `findHouseRoof` 里「已有占地种子就根本不再收门前种子」:
 * 两类种子从不进同一次比较,所以这里不需要(也不该有)一个永远走不到的「种类」分支。
 */
interface Seed { dist: number; key: number }

function betterSeed(a: Seed, b: Seed | null): boolean {
  if (b === null) return true;
  if (a.dist !== b.dist) return a.dist < b.dist;
  return a.key < b.key;
}

/**
 * 从种子格出发 4 邻泛洪出整座房子的屋顶格(显式栈,不递归)。
 * 超过 `HOUSE_ROOF_MAX_CELLS` 或撞到未到的块 ⇒ `null`(整座不淡)。
 */
function floodHouse(rd: HouseRoofRead, seed: Seed): number[] | null {
  const seen = new Set<number>([seed.key]);
  const stack: number[] = [seed.key];
  const cells: number[] = [];
  while (stack.length > 0) {
    const k = stack.pop()!;
    if (cells.length >= HOUSE_ROOF_MAX_CELLS) return null;
    cells.push(k);
    const x = k % HOUSE_ROOF_KEY_STRIDE;
    const y = (k - x) / HOUSE_ROOF_KEY_STRIDE;
    for (let d = 0; d < 4; d += 1) {
      const nx = x + NEIGHBOR_DX[d]!;
      const ny = y + NEIGHBOR_DY[d]!;
      if (nx < 0 || ny < 0 || nx >= HOUSE_ROOF_KEY_STRIDE || ny >= HOUSE_ROOF_KEY_STRIDE) continue;
      const nk = houseRoofKey(nx, ny);
      if (seen.has(nk)) continue;
      const v = rd(nx, ny);
      if (v === undefined) return null;
      if (MEMBER_OBJS.has(objOf(v))) {
        seen.add(nk);
        stack.push(nk);
      }
    }
  }
  cells.sort((a, b) => a - b);
  return cells;
}

/**
 * 玩家在 `(px, py)` 时应淡出哪一座房子的屋顶。
 *
 * 种子两类:占地种子 = 玩家 Chebyshev ≤ `HOUSE_ROOF_FOOT_REACH` 内的屋顶成员格;门前种子 = 窗口内 Chebyshev ≤
 * `HOUSE_ROOF_DOOR_REACH` 的门格的 4 邻里的屋顶成员格。占地种子优先(站在 A 的占地上,旁边 B 的门再近也只淡 A),
 * 同类取最近、再取格键小者,所以相邻多座房子永远只选一座,且同一位置的结果是确定的。
 */
export function findHouseRoof(read: HouseRoofRead, px: number, py: number): HouseRoofScan {
  if (!Number.isFinite(px) || !Number.isFinite(py)) return { cells: NO_CELLS, reads: 0 };
  let reads = 0;
  const rd: HouseRoofRead = (x, y) => {
    reads += 1;
    return read(x, y);
  };
  const gx = Math.floor(px);
  const gy = Math.floor(py);

  let best: Seed | null = null;
  const doors: { x: number; y: number; dist: number }[] = [];
  for (let dy = -WINDOW_R; dy <= WINDOW_R; dy += 1) {
    for (let dx = -WINDOW_R; dx <= WINDOW_R; dx += 1) {
      const x = gx + dx;
      const y = gy + dy;
      const v = rd(x, y);
      if (v === undefined) continue;
      const obj = objOf(v);
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      if (MEMBER_OBJS.has(obj) && dist <= HOUSE_ROOF_FOOT_REACH) {
        const s: Seed = { dist, key: houseRoofKey(x, y) };
        if (betterSeed(s, best)) best = s;
      } else if (obj >= HOUSE_ROOF_DOOR_MIN && obj <= HOUSE_ROOF_DOOR_MAX && dist <= HOUSE_ROOF_DOOR_REACH) {
        doors.push({ x, y, dist });
      }
    }
  }
  /* 占地种子已有 ⇒ 不必再读门的邻格(它永远赢) */
  if (best === null) {
    for (const door of doors) {
      for (let d = 0; d < 4; d += 1) {
        const x = door.x + NEIGHBOR_DX[d]!;
        const y = door.y + NEIGHBOR_DY[d]!;
        const v = rd(x, y);
        if (v === undefined || !MEMBER_OBJS.has(objOf(v))) continue;
        const s: Seed = { dist: door.dist, key: houseRoofKey(x, y) };
        if (betterSeed(s, best)) best = s;
      }
    }
  }
  if (best === null) return { cells: NO_CELLS, reads };
  const cells = floodHouse(rd, best);
  return { cells: cells ?? NO_CELLS, reads };
}

/* ───────────────────────────── 淡入淡出驱动 ───────────────────────────── */

export interface HouseRoofFaderSnapshot {
  /** 正在淡出 / 淡回的房子数(完全恢复的已移除)。 */
  readonly houses: number;
  /** 当前所有房子里最低的不透明度(没有 ⇒ 1)。 */
  readonly minAlpha: number;
  /** 本帧应淡出的房子身份(`scan.cells[0]`);没有 ⇒ -1。 */
  readonly activeId: number;
  /** 读数变化计数(与 `version` 同值)。 */
  readonly version: number;
}

export interface HouseRoofFader {
  /** 每帧调一次:`scan` 是本帧 `findHouseRoof` 的结果,`dtSec` 是帧间隔(秒)。 */
  step(scan: HouseRoofScan, dtSec: number): void;
  /** 某一格屋顶当前的不透明度(不在任何淡出中的房子里 ⇒ 1)。 */
  alphaOf(cellKey: number): number;
  /** 任何一格的不透明度变了就 +1;调用方据此决定要不要重写顶点色(没变就不碰)。 */
  readonly version: number;
  snapshot(): HouseRoofFaderSnapshot;
}

interface FadeEntry { state: RoofFadeState; cells: Set<number> }

/**
 * 淡入淡出驱动:进入的房子目标淡出、离开的房子目标恢复,各自一份进度,切换时旧的淡回与新的淡出同时进行。
 * 进度推进用 `roof_transparency.ts` 的 `advanceFade`(增量夹在到目标的距离内、到点即停,不会逐帧抖);
 * alpha 用它的 `fadeAlpha`(平滑阶跃)。完全恢复的房子立刻从表里移除,表的大小只与「正在动」的房子数有关。
 */
export function createHouseRoofFader(fadeSec: number = ROOF_FADE_SEC): HouseRoofFader {
  const entries = new Map<number, FadeEntry>();
  let version = 0;
  let activeId = -1;
  return {
    step(scan, dtSec): void {
      let changed = false;
      activeId = scan.cells.length === 0 ? -1 : scan.cells[0]!;
      if (activeId >= 0) {
        const e = entries.get(activeId);
        if (e === undefined) {
          entries.set(activeId, { state: { component: activeId, progress: 0, entering: true }, cells: new Set(scan.cells) });
          changed = true;
        } else {
          e.state = { component: activeId, progress: e.state.progress, entering: true };
        }
      }
      for (const [id, e] of entries) {
        if (id !== activeId && e.state.entering) e.state = { component: id, progress: e.state.progress, entering: false };
        const next = advanceFade(e.state, dtSec, fadeSec);
        if (next.progress !== e.state.progress) changed = true;
        e.state = next;
        if (!next.entering && next.progress <= 0) {
          entries.delete(id);
          changed = true;
        }
      }
      if (changed) version += 1;
    },
    alphaOf(cellKey): number {
      let a = 1;
      for (const e of entries.values()) {
        if (e.cells.has(cellKey)) a = Math.min(a, fadeAlpha(e.state.progress));
      }
      return a;
    },
    get version(): number {
      return version;
    },
    snapshot(): HouseRoofFaderSnapshot {
      let minAlpha = 1;
      for (const e of entries.values()) minAlpha = Math.min(minAlpha, fadeAlpha(e.state.progress));
      return { houses: entries.size, minAlpha, activeId, version };
    },
  };
}

/* ───────────────────────────── 屋顶几何(墙 / 屋顶分离) ───────────────────────────── */

export interface HouseRoofSplit {
  /** 去掉屋顶格的块(喂 `planBuildingBoxes` 得到墙 / 门窗盒子);这块没有屋顶格时就是原块本身(不拷贝)。 */
  readonly walls: ChunkInput;
  /** 只留屋顶格的块;这块没有屋顶格 ⇒ `null`(绝大多数块,不分配)。 */
  readonly roofs: ChunkInput | null;
}

/** 屋顶盒子的 obj 号段:372..376(盒子号段 `building_boxes.ts` 的上半;烟囱 384 不是盒子)。 */
function isRoofBox(obj: number): boolean {
  return obj >= ROOF_OBJ_MIN && obj <= BUILDING_OBJ_MAX;
}

export function splitHouseRoofChunk(chunk: ChunkInput): HouseRoofSplit {
  const n = CHUNK_SIZE * CHUNK_SIZE;
  let hasRoof = false;
  for (let i = 0; i < n; i += 1) {
    if (isRoofBox(objOf(chunk.tiles[i] ?? 0))) {
      hasRoof = true;
      break;
    }
  }
  if (!hasRoof) return { walls: chunk, roofs: null };
  const wallTiles = new Uint32Array(n);
  const roofTiles = new Uint32Array(n);
  for (let i = 0; i < n; i += 1) {
    const v = chunk.tiles[i] ?? 0;
    if (isRoofBox(objOf(v))) roofTiles[i] = v;
    else wallTiles[i] = v;
  }
  return {
    walls: { key: chunk.key, cx: chunk.cx, cy: chunk.cy, tiles: wallTiles },
    roofs: { key: chunk.key, cx: chunk.cx, cy: chunk.cy, tiles: roofTiles },
  };
}

export interface HouseRoofSkin {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** RGBA,每顶点 4 个分量,初始 alpha 全 1;three 的 `color` 属性 itemSize 4 时走 `USE_COLOR_ALPHA`。 */
  readonly colors: Float32Array;
  readonly indices: Uint32Array;
  readonly faceCount: number;
  /** 每个面所属的格键(`faceCells[f]`),顶点 alpha 按它从驱动取值。 */
  readonly faceCells: Int32Array;
}

/**
 * 屋顶块的盒子几何(RGBA 顶点色)+ 每面所属格。
 * 面 → 格不靠面序:取四顶点质心沿法线退半格再 `floor`(顶面法线竖直 ⇒ 质心本身落在格内;侧面质心在格边上、
 * 沿水平法线退半格回到格内)。盒子坐标是世界格坐标(`building_boxes.ts` 用 `chunk.cx * 16 + bx`),整数 + 0.5 在 float32 里精确。
 */
export function planHouseRoofSkin(roofChunk: ChunkInput): HouseRoofSkin {
  const b = planBuildingBoxes(roofChunk);
  const verts = b.faceCount * 4;
  const colors = new Float32Array(verts * 4);
  for (let i = 0; i < verts; i += 1) {
    colors[i * 4] = b.colors[i * 3]!;
    colors[i * 4 + 1] = b.colors[i * 3 + 1]!;
    colors[i * 4 + 2] = b.colors[i * 3 + 2]!;
    colors[i * 4 + 3] = 1;
  }
  const faceCells = new Int32Array(b.faceCount);
  for (let f = 0; f < b.faceCount; f += 1) {
    const o = f * 12;
    const mx = (b.positions[o]! + b.positions[o + 3]! + b.positions[o + 6]! + b.positions[o + 9]!) / 4;
    const my = (b.positions[o + 1]! + b.positions[o + 4]! + b.positions[o + 7]! + b.positions[o + 10]!) / 4;
    faceCells[f] = houseRoofKey(Math.floor(mx - 0.5 * b.normals[o]!), Math.floor(my - 0.5 * b.normals[o + 1]!));
  }
  return { positions: b.positions, normals: b.normals, colors, indices: b.indices, faceCount: b.faceCount, faceCells };
}

export interface HouseRoofAlphaResult {
  /** 有没有写过新值(没写 ⇒ 调用方不必标记 `needsUpdate`)。 */
  readonly changed: boolean;
  /** 有没有任何一面 alpha < 1(是 ⇒ 该 mesh 要用透明材质;否 ⇒ 用不透明材质,与淡出前同一画面同一性能)。 */
  readonly faded: boolean;
}

/** 把每面的 alpha 写进 RGBA 顶点色的 A 分量(一个面的 4 个顶点同值)。`colors` 是 `Float32Array`,比较前先 `fround`。 */
export function applyHouseRoofAlpha(
  colors: Float32Array,
  faceCells: ArrayLike<number>,
  alphaOf: (cellKey: number) => number,
): HouseRoofAlphaResult {
  let changed = false;
  let faded = false;
  for (let f = 0; f < faceCells.length; f += 1) {
    const a = alphaOf(faceCells[f]!);
    if (a < 1) faded = true;
    const a32 = Math.fround(a);
    for (let k = 0; k < 4; k += 1) {
      const i = (f * 4 + k) * 4 + 3;
      if (colors[i] !== a32) {
        colors[i] = a32;
        changed = true;
      }
    }
  }
  return { changed, faded };
}

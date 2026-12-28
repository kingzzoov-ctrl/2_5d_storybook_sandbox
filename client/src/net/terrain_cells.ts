/**
 * WS-FND-317 · 客户端预测用的地形读口(纯函数,不 import three / document)。
 *
 * ## 它解决什么
 * 服务端 `applyPlayerMove` 在主世界带地形碰撞(`slideMove`),上行带的又是预测器的**绝对位置**;
 * 客户端预测若不带同一份规则,顶着树 / 河岸推摇杆时每包都越界、每包一个世界拒收。
 * 这里把客户端块存储(`ClientChunkStore`)包成 `shared/world/passable.ts` 要的 `CellReader`,
 * 再包一层 `slideMove`,由 `prediction.ts#PredictParams.slide` 注入。
 *
 * ## 「块没到」≠「世界外」
 * `passable.ts#blockedAt` 对读口返回 `null` 的格一律当障碍(服务端的 `null` 只代表世界外)。
 * 客户端的块是分批下发的,没到的块也读不到 ⇒ 如果在这里返回 `null`,玩家会被一堵看不见的墙挡在块边界上。
 * 所以块没到 ⇒ 返回一格**开阔平地**(放行,等于回到改前的纯运动学);服务端稀疏块里没创建的块读到的
 * `EMPTY_TILE`(GROUND / VOID / 无物件)在通行判定上与它等价。
 * 客户端不知道世界边长,世界外仍由服务端拒、客户端重锚,与改前一样,这里不去猜。
 */

import { terrainChunkKey } from '../../../shared/net/terrain.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { POS_SCALE } from '../../../shared/types/wire.ts';
import { BaseFluid, CHUNK_SIZE, Elevation, unpackTile } from '../../../shared/types/tile.ts';
import { blockedAt, slideMove, type CellReader, type CellView } from '../../../shared/world/passable.ts';
import type { ClientChunkStore } from './chunk_store.ts';
import type { TerrainSlide } from './prediction.ts';

type ChunkRead = Pick<ClientChunkStore, 'get'>;
type ConnectionChunkRead = ChunkRead & { readonly ready: boolean };
const displaySourceByReader = new WeakMap<CellReader, ChunkRead>();
const currentMovementSource = new WeakMap<ChunkRead, ConnectionChunkRead>();

/** Bind current-socket chunks for collision prediction only, not for terrain display or tap picking. */
export function bindConnectionTerrainForMovement(display: ChunkRead, current: ConnectionChunkRead): void {
  currentMovementSource.set(display, current);
}

/** 块没到时给的那一格:开阔平地(不挡路、不是水、不高于身体)。每次返回新对象,调用方改它不会污染别处。 */
function openCell(): CellView {
  return { elev: Elevation.GROUND, base: BaseFluid.GRASS, floor: 0, obj: 0 };
}

/**
 * 把块存储包成通行读口。入参是**格坐标**(整数,可为负);块 = `floor(格 / CHUNK_SIZE)`,
 * 块内下标 = `by * CHUNK_SIZE + bx`(行优先,与 `stage/ground_height.ts` 和线上编码同口径)。
 * 块内坐标用「格 − 块 × CHUNK_SIZE」取,而不是 `%`:`%` 对负数给负余数,会读到块外。
 */
export function cellReaderOf(store: Pick<ClientChunkStore, 'get'>): CellReader {
  const read: CellReader = (wx: number, wy: number): CellView => {
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cy = Math.floor(wy / CHUNK_SIZE);
    const chunk = store.get(terrainChunkKey(cx, cy));
    if (chunk === undefined) return openCell();
    const f = unpackTile(chunk.tiles[(wy - cy * CHUNK_SIZE) * CHUNK_SIZE + (wx - cx * CHUNK_SIZE)] ?? 0);
    return { elev: f.elev, base: f.base, floor: f.floor, obj: f.obj };
  };
  displaySourceByReader.set(read, store);
  return read;
}

/** 与服务端 `applyPlayerMove` 同一份 `slideMove`(玩家半径取 `RADIUS_PLAYER`,与服务端刚体默认半径同值)。 */
function serverSlideOf(cellAt: CellReader): TerrainSlide {
  const display = displaySourceByReader.get(cellAt);
  const current = display === undefined ? undefined : currentMovementSource.get(display);
  const movementCellAt = current === undefined ? cellAt : cellReaderOf(current);
  return (x0, y0, x1, y1, z) => {
    // One connection-scoped source for both the quantized start correction
    // and the actual slide; retained display terrain must not steer either.
    const read = current?.ready === true ? movementCellAt : cellAt;
    const from = x0 === x1 && y0 === y1 ? { x: x0, y: y0 } : clearStart(x0, y0, z, read);
    const s = slideMove(from.x, from.y, x1 === x0 ? from.x : x1, y1 === y0 ? from.y : y1, RADIUS_PLAYER, z, read);
    return { x: s.x, y: s.y };
  };
}

/**
 * 一个轴上,身体越过格线不超过半个下行单位 ⇒ 还原到服务端那样的贴边点;否则原样返回。
 *
 * 起点没压着任何东西时也要还原:服务端贴墙走到墙角时身体还在本行,取整后却多伸进邻行约
 * 0.0004 格,往前走会被邻行那一格挡住,服务端却走得过去。空地上最多挪半个下行单位。
 */
function offLine(v: number): number {
  const half = 0.5 / POS_SCALE;
  const far = Math.floor(v + RADIUS_PLAYER);
  if (v + RADIUS_PLAYER - far <= half) return far - RADIUS_PLAYER - 1e-9;
  const near = Math.ceil(v - RADIUS_PLAYER);
  if (near - (v - RADIUS_PLAYER) <= half) return near + RADIUS_PLAYER + 1e-9;
  return v;
}

/**
 * 起点只因下行坐标取整(1/POS_SCALE 格)压进墙里、或多伸过格线时,先按 `offLine` 还原到贴边点;
 * 还压着(斜着贴墙角)就退到不压墙的邻点;压得更深的原样返回。
 *
 * `slideMove` 对「起点已经压着障碍」整段放行(脱困用)。服务端贴墙点是 211.649999999,下行取整成
 * 211.650390625,深了约 0.0004 格 ⇒ 预测走进墙里,再被服务端逐帧拉回。
 */
function clearStart(x: number, y: number, z: number, cellAt: CellReader): { x: number; y: number } {
  const stuck = (px: number, py: number): boolean =>
    blockedAt(px, py, RADIUS_PLAYER, z, cellAt(Math.floor(px), Math.floor(py)), cellAt);
  const flush = { x: offLine(x), y: offLine(y) };
  if (!stuck(flush.x, flush.y)) return flush;
  const e = 1 / POS_SCALE;
  /* 先试单轴(贴一面墙),再试斜向(墙角两轴一起压进)。 */
  for (const [dx, dy] of [[0, -e], [0, e], [-e, 0], [e, 0], [-e, -e], [e, -e], [-e, e], [e, e]] as const) {
    if (!stuck(x + dx, y + dy)) return { x: x + dx, y: y + dy };
  }
  return { x, y };
}

/**
 * 预测器用的入口:起点因取整压着墙或多伸过格线时,从还原/退开的点出发,再走与服务端同一份滑墙。
 * 目标按轴取:要动的那一轴仍走到原目标(往外走不少走),不动的那一轴用退开后的值
 * (否则横着走时目标还压在墙里)。站着不动什么都不改。
 */
export function terrainSlideOf(cellAt: CellReader): ReturnType<typeof serverSlideOf> {
  return serverSlideOf(cellAt);
}

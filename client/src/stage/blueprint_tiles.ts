/**
 * WS-FND-299 · 蓝图框选读**真地形**:块表与按 (gx, gy, z) 取格 —— 纯函数(不 import three,node 里能直接断言)。
 *
 * ## 为什么要有这个文件
 * 修前 `three/boot.ts` 的 `tileAt` 读 `roofMask.tiles`:启动时把设计图占位块铺进 `WORLD_CELLS`(= `demo_world.ts` 的 64)
 * 宽的本地数组,写侧不检查 gx、gy < 64 会回绕污染、还被盖了 (44,44) 周围的人造印章;读侧越界(≥ 64)恒返回 0,
 * 而客户端实际渲染的是设计图(192 格)或服务端下发的主世界(512 格)⇒ 营地、东南角框选 `filled` 恒为 0。
 * 另外 `tileAt` 是两参函数却被当三参 `getTile(x, y, z)` 传给 `collectBlueprint`:z 被忽略,三层都收到同一份 tile,
 * 「非空构件」被数成 3 倍。`collectBlueprint` 的契约本来就是「32 位单元值,缺失返回 0」,所以**读侧修就够**。
 *
 * ## 三个函数
 * - `putBlueprintChunks(table, chunks)`:把一批块按块写进块表(**整块覆盖**,不合并)。启动时喂设计图占位块,
 *   服务器块落地时喂本次要重建的块(与 `fillGroundZ` 用**同一份** `plan.rebuild`,不另算一份「哪些块变了」)。
 * - `blueprintTileAt(table, gx, gy, z)`:`collectBlueprint` 的 `getTile`。只在 `ELEV_TO_Z[elev] === z` 的那一层返回
 *   该格的整格值(32 位单元,含 obj / base / floor 等全部字段),别的层返回 0 ⇒ 每格恰落在四层中的一层,多层采集不重复。
 *   缺块 / 越界 / 非有限坐标 / 不是层值的 z 一律返回 0(与 `groundItemZ` 的「缺块读 0」同口径)。
 * - `BlueprintTileTable`:块表类型,键 = `"cx,cy"`(与 `ChunkInput.key` / `ClientChunkStore` 的键同一口径)。
 *
 * ## 取舍
 * 块表存**块字节的引用**而不是拷贝:`ClientChunkStore.chunks()` 每次落地都换一份新的 `Uint32Array`(解码时新造、不与线上缓冲共享),
 * 引用不会被原地改写;拷贝 512×512 的主世界要多占 1 MB 且每次块落地都要再拷一遍。
 * 块表只是另一张**读表**,不参与建面:建面与立牌仍走 `plan.rebuild` / `meshes`,不受它影响。
 */
import { unpackTile } from '../../../shared/types/tile.ts';
import { CHUNK_SIZE, ELEV_TO_Z, type ChunkInput } from './tile_mesh.ts';

/** 块表:`"cx,cy"` → 该块 256 格(块内顺序按 y 行优先,`idx(bx,by) = by * CHUNK_SIZE + bx`)。 */
export type BlueprintTileTable = Map<string, ArrayLike<number>>;

/**
 * 把一批块写进块表(同一块再次写入 ⇒ 后者为准:服务器改了地形、那一块变脏重发时,表要跟着变)。
 * 键取 `cx` / `cy` 现算,不信 `chunk.key`:读侧按 `floor(gx / CHUNK_SIZE)` 取块,写读两侧必须是同一个算法。
 */
export function putBlueprintChunks(table: BlueprintTileTable, chunks: readonly ChunkInput[]): void {
  for (const chunk of chunks) table.set(`${chunk.cx},${chunk.cy}`, chunk.tiles);
}

/**
 * 蓝图采集用的 `getTile(gx, gy, z)`:这一格的整格值,仅当这一格的海拔层 `ELEV_TO_Z[elev]` 等于 `z`,否则 0。
 *
 * 取格用 `Math.floor`:格坐标可能带小数(屏幕反投影来的),归属的格始终是 `floor(gx), floor(gy)`。
 * 块 = `floor(坐标 / CHUNK_SIZE)`,块内偏移 = 坐标 − 块起点(负坐标时也落在 0..15)。
 */
export function blueprintTileAt(table: BlueprintTileTable, gx: number, gy: number, z: number): number {
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return 0;
  const x = Math.floor(gx);
  const y = Math.floor(gy);
  const cx = Math.floor(x / CHUNK_SIZE);
  const cy = Math.floor(y / CHUNK_SIZE);
  const tiles = table.get(`${cx},${cy}`);
  if (tiles === undefined) return 0;
  const v = tiles[(y - cy * CHUNK_SIZE) * CHUNK_SIZE + (x - cx * CHUNK_SIZE)] ?? 0;
  return ELEV_TO_Z[unpackTile(v).elev] === z ? v : 0;
}

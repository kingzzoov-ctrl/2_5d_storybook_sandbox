/**
 * WS-FND-256 · 立牌脚下的地面高度:建表与站姿高度 —— 纯函数(不 import three,node 里能直接断言)。
 *
 * ## 为什么要有这个文件(取证 A 的读数 + 探针的根因)
 * `three/boot.ts` 的 `zAt`(格 → 地形高程)修前只在启动时按**设计图占位块**(192×192,共 36864 项)建一次,
 * 服务器块落地(`applyTerrainChunks`)之后没有任何人再写它。主世界是 512×512,Boss 站位横坐标 ≥ 207、
 * 祭坛也在表外 ⇒ `zAt.get(...) ?? 0` 查空后兜底成 0 ⇒ Boss 立牌 z = 0、脚底阴影 z = 0 + `SHADOW_LIFT`,
 * 而台地(elev=2)的地形顶面是 1:阴影在地形里面,被盖住。
 * 玩家 / 居民 / 小怪的阴影吃的是同一张表,所以在台地上同样被盖(不是抬升量不够:0.04 抬在顶面之上就看得见)。
 *
 * ## 两个函数
 * - `fillGroundZ(zAt, chunks)`:把一批块按块字节写进表(**整块覆盖**,不合并)。启动时喂设计图占位块,
 *   服务器块落地时喂本次要重建的块;没落地的格不写,仍由调用方 `?? 0` 兜底。
 * - `standZOf(groundZ, authorityZ)`:立牌站在哪个高度。**服务端权威 z 是绝对海拔**
 *   (物理层落地时 `b.z = groundZAt = elev - 1`,静止站在台地上的刚体 z = 1,不是 0),所以修好 `zAt` 之后
 *   再「地面 + 权威 z」会把站在台地上的人多抬一格(1 + 1 = 2)。绝对海拔高出地面的那一截才是真的离地高度。
 *   地面 ≤ 0 的格(平地、深沟)保持修前的 `地面 + z`:服务端把 z 硬钳在 ≥ 0,深沟格的 z 恒为 0,
 *   立牌一直画在 -1 —— 这是修前的表现,不在本刀改动范围。
 */
import { unpackTile } from '../../../shared/types/tile.ts';
import { CHUNK_SIZE, ELEV_TO_Z, type ChunkInput } from './tile_mesh.ts';

/**
 * 把一批块的地面高度写进 `zAt`(键 = `"格x,格y"`,值 = `ELEV_TO_Z[该格 elev]`)。
 *
 * 同一格再次写入 ⇒ 后者为准(服务器改了地形、那一块变脏重发时,表要跟着变)。
 * 返回 void:调用方持有这张表,这里只改它。
 */
export function fillGroundZ(zAt: Map<string, number>, chunks: readonly ChunkInput[]): void {
  for (const chunk of chunks) {
    const x0 = chunk.cx * CHUNK_SIZE;
    const y0 = chunk.cy * CHUNK_SIZE;
    for (let by = 0; by < CHUNK_SIZE; by += 1) {
      for (let bx = 0; bx < CHUNK_SIZE; bx += 1) {
        const f = unpackTile(chunk.tiles[by * CHUNK_SIZE + bx] ?? 0);
        zAt.set(`${x0 + bx},${y0 + by}`, ELEV_TO_Z[f.elev] ?? 0);
      }
    }
  }
}

/**
 * 立牌的世界 z。
 *
 * ```text
 * 地面 > 0(台地 / 高台):max(地面, 权威 z)   权威 z 是绝对海拔 ⇒ 落稳时 = 地面;起跳时高出地面的那截才抬
 * 地面 ≤ 0(平地 / 深沟):地面 + 权威 z       与修前逐位相同
 * ```
 * 坏数(非有限)一律按 0 兜底:地面非有限 ⇒ 0;权威 z 非有限 ⇒「站在地面」(与 `placementForHeight` 同口径)。
 * 权威 z 滞后于地面(刚走上台地、z 还是 0)时取地面:立牌停在台地顶面,不沉进去。
 */
export function standZOf(groundZ: number, authorityZ: number): number {
  const gz = Number.isFinite(groundZ) ? groundZ : 0;
  const z = Number.isFinite(authorityZ) ? authorityZ : 0;
  return gz > 0 ? Math.max(gz, z) : gz + z;
}

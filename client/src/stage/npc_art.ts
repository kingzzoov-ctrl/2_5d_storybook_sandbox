/**
 * 16 位故事居民的原画立牌(`docs/CR-DRAFT-NPC-LOOK.md` S1:D2=A 保持原画,走整图路径)。
 *
 * 图是 `assets/npc/<居民 id>.png`:四视图的正面抠底、裁掉留白、缩到 256 像素高,造型保持原画。
 * 四视图的 T 字只是设计时方便看造型,进游戏要自然站姿:8 张已把两臂从肩部放下(cocoa、lighthouse、gingerling、
 * mushroom_girl、painter、postman、tick、watchman),其余 8 张仍是 T 字,待补。
 * 只在客户端按 id 对上,线上格式与 `shared/**` 都不动;名单外的居民照旧走图集格。
 * 图裁到了包围盒,所以脚底就是图的下边缘。
 */
import { ATLAS_ANCHOR_Y } from './assembly_math.ts';

export const NPC_ART_IDS: readonly string[] = [
  'npc_cocoa',
  'npc_flutist',
  'npc_fox_cub',
  'npc_gingerling',
  'npc_hourglass',
  'npc_lamplighter',
  'npc_lighthouse',
  'npc_meadow_keeper',
  'npc_mushroom_girl',
  'npc_painter',
  'npc_postman',
  'npc_shepherd',
  'npc_sluice',
  'npc_starpolisher',
  'npc_tick',
  'npc_watchman',
];

/** 原画人物的世界高 = 立牌格高 × 本比值:对齐图集占位人物(第 239 格实测占格高 58/64 行)。 */
export const NPC_ART_HEIGHT_RATIO = 58 / 64;

/**
 * 立牌锚点在原画里的高度(自下边缘起,占图高的比例)。图集角色格 320–325 的鞋底画到第 61 行,
 * 比锚点(第 `ATLAS_ANCHOR_Y × 64 = 54.4` 行)低 6.6 行;原画若把下边缘钉在锚点上,会比图集角色高出这一截。
 */
export const NPC_ART_CENTER_Y = (61 - ATLAS_ANCHOR_Y * 64) / 58;

/** 相对地址(打包用 `base: './'`);名单外返回 `null`。 */
export function npcArtUrl(id: string): string | null {
  return NPC_ART_IDS.includes(id) ? `npc/${id}.png` : null;
}

/** 立牌的世界尺寸:高取 `height`,宽按原图比例;尺寸读不到时返回 `null`。 */
export function npcArtScale(
  imageWidth: number, imageHeight: number, height: number,
): { x: number; y: number } | null {
  if (!(imageWidth > 0) || !(imageHeight > 0) || !(height > 0)) return null;
  return { x: height * imageWidth / imageHeight, y: height };
}

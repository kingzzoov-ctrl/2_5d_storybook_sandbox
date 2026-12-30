/**
 * 玩家、甜莓果冻怪、果冻国王、绵羊、野猪的原画立牌(纯数据,不 import three)。
 *
 * 图在 `assets/actor/`,都裁到了包围盒。图的下边缘对齐图集格的内容下沿(第 61 行),
 * 换图不挪落脚点。名单外的实体照旧走图集格。
 */
import { ATLAS_ANCHOR_Y } from './assembly_math.ts';
import { CHARACTER_ATLAS_COUNT, CHARACTER_ATLAS_ID_BASE, characterAtlasId } from './entity_sprites.ts';

export interface ActorArtSpec {
  /** 相对地址(打包用 `base: './'`)。 */
  url: string;
  /** 图高占原立牌边长的比例。 */
  heightRatio: number;
}

/** 玩家的衣色数与图集角色格数一致:同一个 id 永远是同一身衣服。 */
export const PLAYER_ART: readonly ActorArtSpec[] = Array.from(
  { length: CHARACTER_ATLAS_COUNT },
  (_, i) => ({ url: `actor/player_${i}.png`, heightRatio: 58 / 64 }),
);
export const SLIME_ART: ActorArtSpec = { url: 'actor/jelly_0.png', heightRatio: 0.62 };
export const JELLY_KING_ART: ActorArtSpec = { url: 'actor/king_0.png', heightRatio: 0.9 };
export const SHEEP_ART: ActorArtSpec = { url: 'actor/sheep_0.png', heightRatio: 0.66 };
export const BOAR_ART: ActorArtSpec = { url: 'actor/boar_0.png', heightRatio: 0.62 };

const MOB_ART: ReadonlyMap<string, ActorArtSpec> = new Map([
  ['mob_slime_green', SLIME_ART], ['mob_sheep', SHEEP_ART], ['mob_boar', BOAR_ART],
]);

export function playerArt(id: string): ActorArtSpec {
  return PLAYER_ART[characterAtlasId(id) - CHARACTER_ATLAS_ID_BASE]!;
}

/** 远端实体:`label` 对生物是物种 id。没有原画返回 `null`。 */
export function entityArt(kind: string, label: string, entityId: string): ActorArtSpec | null {
  if (kind === 'player') return playerArt(entityId);
  return MOB_ART.get(label) ?? null;
}

/** `key` 是 Boss 立牌键 `boss:<bossId>`。 */
export function bossArt(key: string): ActorArtSpec | null {
  return key === 'boss:boss_jelly_king' ? JELLY_KING_ART : null;
}

export interface ActorArtFrame {
  width: number;
  height: number;
  /** 立牌锚点自下边缘起、占图高的比例。 */
  centerY: number;
}

/** `size` 是原立牌边长(世界单位);尺寸不合法返回 `null`。 */
export function actorArtFrame(
  naturalWidth: number, naturalHeight: number, size: number, heightRatio: number,
): ActorArtFrame | null {
  if (!(naturalWidth > 0 && naturalHeight > 0 && size > 0 && heightRatio > 0)) return null;
  const height = size * heightRatio;
  return {
    width: height * (naturalWidth / naturalHeight),
    height,
    centerY: (61 / 64 - ATLAS_ANCHOR_Y) / heightRatio,
  };
}

/** 相机视图坐标里的一块立牌:`x / y` 是锚点,`depth` 越小离镜头越近。 */
export interface ViewCard {
  x: number;
  y: number;
  depth: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

/** 挡住玩家时 Boss、原画野怪与居民的不透明度:看得见自己,也看得出对方还在。 */
export const COVER_OPACITY = 0.45;

/** `front` 是否盖在 `back` 上:不比它远,且画面上两块矩形相交。 */
export function covers(front: ViewCard, back: ViewCard): boolean {
  if (!(front.depth <= back.depth)) return false;
  const fx = front.x - front.centerX * front.width;
  const fy = front.y - front.centerY * front.height;
  const bx = back.x - back.centerX * back.width;
  const by = back.y - back.centerY * back.height;
  return fx < bx + back.width && bx < fx + front.width
    && fy < by + back.height && by < fy + front.height;
}

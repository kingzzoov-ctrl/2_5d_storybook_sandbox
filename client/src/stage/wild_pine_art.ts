/**
 * 野生暖松的立树图(G97)。树图单独一张,画立牌前在内存里贴进图集副本的 358 号空格。
 *
 * 为什么不写进 `assets/atlas_sprites.png`:图集只登记了 358 帧,`WS-FND-285` 要求看得见的物件
 * 都用登记过的帧。所以立牌规划(`planObjSprites`)的输出不变,只在摆立牌时换格。
 * 树图没加载到 ⇒ 不换格,野生暖松照旧画原木。
 */
import { ATLAS_SPRITE_COUNT, frameRectOfCell } from './assembly_math.ts';
import { WILD_PINE_CELLS, WILD_PINE_STRIDE } from './wild_pines.ts';

export const WILD_PINE_ART_URL = 'tree/pine.png';
/** 第一个没登记的格(row-major 358),只有内存里的副本在这一格有图 */
export const WILD_PINE_ART_CELL = ATLAS_SPRITE_COUNT;
export const WILD_PINE_HEIGHT_PX = 32;
const PINE_OBJ_ID = 101;

/** 立树图;拿不到就返回 `null`,野生暖松照旧画原木。 */
export function loadWildPineImage(): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = WILD_PINE_ART_URL;
  });
}

interface SkinnableProp {
  kind: string;
  id: number;
  x: number;
  y: number;
  atlasCell: number;
  heightPx: number;
}

/** 清单上的野生暖松换成立树的格号和高度;其余原样返回(同一个对象)。 */
export function wildPineSkin<T extends SkinnableProp>(it: T, artReady: boolean): T {
  if (!artReady || it.kind !== 'obj' || it.id !== PINE_OBJ_ID) return it;
  if (!WILD_PINE_CELLS.has(it.y * WILD_PINE_STRIDE + it.x)) return it;
  return { ...it, atlasCell: WILD_PINE_ART_CELL, heightPx: WILD_PINE_HEIGHT_PX };
}

/** 图集副本 + 358 号格的树。拿不到 2d 画布 ⇒ `null`。 */
export function atlasWithWildPine(
  atlas: HTMLImageElement,
  pine: HTMLImageElement,
  createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas'),
): HTMLImageElement | null {
  const canvas = createCanvas();
  canvas.width = atlas.width;
  canvas.height = atlas.height;
  const g = canvas.getContext('2d');
  if (g === null) return null;
  g.drawImage(atlas, 0, 0);
  const r = frameRectOfCell(WILD_PINE_ART_CELL);
  g.drawImage(pine, r.x, r.y, r.w, r.h);
  /* 立牌两条路径只拿它当贴图源、读 width / height,画布同样满足 */
  return canvas as unknown as HTMLImageElement;
}

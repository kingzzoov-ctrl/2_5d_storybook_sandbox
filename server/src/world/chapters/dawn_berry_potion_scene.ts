import { BaseFluid, Elevation } from '../../../../shared/types/tile.ts';
import { buildDawnTownScene, DAWN_TOWN_ROADS, type DawnTownCell } from './dawn_town_scene.ts';

export const DAWN_BERRY_POTION_MAP = 'dawn-town-berry-potion-study@1';
const cell = (x: number,y: number): DawnTownCell => Object.freeze([x,y] as const);
export const DAWN_BERRY_POTION_SITES = Object.freeze({
  dyeVat: Object.freeze({at:cell(12,4),obj:505}),
  practicePost: Object.freeze({at:cell(15,17),obj:532}),
});
export const DAWN_BERRY_POTION_TEXT = Object.freeze({
  name: '甜莓急救练习',
  brew: '在染缸，用自己的浓缩果酱和空药水瓶调一份。满血时不必喝。',
  practice: '自愿试一次软垫木偶。它只碰自己，别拿治疗饮练复苏。',
});

/** New opt-in Dawn fixture, never installed by the normal Dawn builder. */
export function buildDawnBerryPotionScene() {
  const base = buildDawnTownScene(), tiles = base.tiles.slice();
  const centerline = new Set<string>();
  for (const road of Object.values(DAWN_TOWN_ROADS)) {
    let [x,y] = road[0]!;
    centerline.add(x+','+y);
    for (const [endX,endY] of road) {
      while (x!==endX || y!==endY) {
        x += Math.sign(endX-x); y += Math.sign(endY-y);
        centerline.add(x+','+y);
      }
    }
  }
  for (const {at:[x,y],obj} of Object.values(DAWN_BERRY_POTION_SITES)) {
    const i = y*base.engineSize+x, t = tiles[i];
    if (!t || centerline.has(x+','+y) || t.obj!==0 || t.elev!==Elevation.GROUND ||
        t.base!==BaseFluid.GRASS || t.floor!==2) throw new Error('Dawn potion fixture must stay on a dry shoulder');
    tiles[i] = Object.freeze({...t,obj});
  }
  return Object.freeze({...base, mapVersion:DAWN_BERRY_POTION_MAP, tiles:Object.freeze(tiles)});
}

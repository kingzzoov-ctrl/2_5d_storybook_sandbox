import { BaseFluid, Elevation, packTile } from '../../../../shared/types/tile.ts';
import { buildDawnTownScene, DAWN_TOWN_ROADS, DAWN_TOWN_SITES, type DawnTownCell } from './dawn_town_scene.ts';
import { buildDawnBerryPotionScene, DAWN_BERRY_POTION_SITES } from './dawn_berry_potion_scene.ts';

export const DAWN_STARTER_FORAGE_MAP = 'dawn-town-starter-foraging@2';
const cell=(x:number,y:number):DawnTownCell=>Object.freeze([x,y] as const);
export const DAWN_STARTER_FORAGE = Object.freeze({
  'gate-windfall':Object.freeze({at:cell(7,11),itemId:101,kind:'loose-windfall',line:'晨风把干枝吹到了林缘。捡地上的，不砍树。'}),
  'outer-windfall':Object.freeze({at:cell(17,17),itemId:101,kind:'loose-windfall',line:'外环的暖松下落了一截干枝。'}),
  'fountain-pebble':Object.freeze({at:cell(11,13),itemId:106,kind:'hand-pebble',line:'泉边散着云母圆石，徒手就能捡。'}),
  'express-pebble':Object.freeze({at:cell(23,12),itemId:106,kind:'hand-pebble',line:'沿石路看外侧的圆石堆。工具还没做，也能捡。'}),
} as const);
export type DawnStarterSource = keyof typeof DAWN_STARTER_FORAGE;
export const DAWN_STARTER_SOURCE_KEYS = Object.freeze(Object.keys(DAWN_STARTER_FORAGE) as DawnStarterSource[]);
export const isDawnStarterSource=(v:unknown):v is DawnStarterSource=>typeof v==='string'&&Object.hasOwn(DAWN_STARTER_FORAGE,v);

/** Loose branches are engine ground markers on free dry shoulders, not
 * living tree tiles. The two barehand pebble sites use real #106 terrain.
 * Both are physical anchor views; private ledger receipts decide availability. */
export function buildDawnStarterForagingScene() {
  const base=buildDawnTownScene(), tiles=base.tiles.slice(), centers=new Set<string>();
  for(const road of Object.values(DAWN_TOWN_ROADS)){
    let [x,y]=road[0]!;
    centers.add(x+','+y);
    for(const [xx,yy] of road){
      while(x!==xx||y!==yy){x+=Math.sign(xx-x);y+=Math.sign(yy-y);centers.add(x+','+y);}
    }
  }
  const installed=new Set<number>();
  for(const {at:[x,y],itemId,kind} of Object.values(DAWN_STARTER_FORAGE)){
    const i=y*base.engineSize+x,t=tiles[i];
    if(!t || centers.has(x+','+y)||installed.has(i)||t.elev!==Elevation.GROUND||t.base!==BaseFluid.GRASS||t.obj!==0||t.floor!==2)
      throw new Error('Starter material site must use a distinct dry shoulder');
    installed.add(i);
    if(kind==='hand-pebble')tiles[i]=Object.freeze({...t,obj:itemId});
  }
  const bench=DAWN_TOWN_SITES.bench.at;
  if(tiles[bench[1]*base.engineSize+bench[0]]?.obj!==502)throw new Error('Expected original Dawn workbench');
  return Object.freeze({...base,mapVersion:DAWN_STARTER_FORAGE_MAP,tiles:Object.freeze(tiles)});
}


/** Exact union of the existing trainer and foraging fixtures, not an alias
 * for either prior scene revision or the default Dawn room. */
export const DAWN_STARTER_ECONOMY_MAP = 'dawn-town-starter-economy@1';
export function buildDawnStarterEconomyScene() {
  const forage=buildDawnStarterForagingScene(), potion=buildDawnBerryPotionScene();
  if(forage.width!==potion.width||forage.height!==potion.height||forage.engineSize!==potion.engineSize)
    throw new Error('Incompatible Dawn economy scene sizes');
  const tiles=forage.tiles.slice();
  const sources=new Set(Object.values(DAWN_STARTER_FORAGE).map(s=>s.at[0]+','+s.at[1]));
  for(const {at:[x,y],obj} of Object.values(DAWN_BERRY_POTION_SITES)){
    const i=y*forage.engineSize+x, before=tiles[i], after=potion.tiles[i];
    if(!before||!after||before.obj!==0||sources.has(x+','+y)||after.obj!==obj||
        packTile(before)!==packTile({...after,obj:0}))throw new Error('Dawn economy authored fixtures overlap');
    tiles[i]=after;
  }
  return Object.freeze({...forage,mapVersion:DAWN_STARTER_ECONOMY_MAP,tiles:Object.freeze(tiles)});
}

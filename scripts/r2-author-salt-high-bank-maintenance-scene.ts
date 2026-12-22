import { BaseFluid, Elevation } from '../shared/types/tile.ts';
import {
  SALT_TIDE_CHAPTER, SALT_TIDE_NODES, SALT_TIDE_ROADS, SALT_TIDE_SITES, type SaltTideCell,
} from '../server/src/world/chapters/salt_tide_strait_scene.ts';
import {
  SALT_BEACON_STORY_SITES, SALT_STORY_WATER,
} from '../server/src/world/chapters/salt_tide_beacon_story_scene.ts';
import {
  SALT_EAST_SHORE_AUTHOR, SALT_EAST_SHORE_AUTHOR_MAP, buildSaltEastShoreAuthorScene,
} from './r2-author-salt-river-bank-scene.ts';
import { withR2AuthorCoastPaving } from './r2-author-coast-paving.ts';

export const SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP='salt-tide-strait-high-bank-maintenance-study@1';
const cell=(x:number,y:number):SaltTideCell=>Object.freeze([x,y] as const);
const n=SALT_TIDE_NODES;
const wallBeforeBasin=cell(40,46);
const toGaugeShelf=Object.freeze([n.gauge,cell(38,46),cell(38,49)]);
const toHarborLayby=Object.freeze([n.harbor,cell(70,35)]);
export const SALT_HIGH_BANK_MAINTENANCE_AUTHOR=Object.freeze({
  region:SALT_TIDE_CHAPTER,mapVersion:SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP,
  underlay:SALT_EAST_SHORE_AUTHOR_MAP,originalFoot:n.gauge,hold:cell(33,36),
  closure:Object.freeze([...SALT_EAST_SHORE_AUTHOR.closure,wallBeforeBasin]),
  toSafety:SALT_TIDE_ROADS.gaugeRetreat,
  // Different T3–T4 rise, not a T0, T8 or T10 transfer.
  toSafetyShoulder:Object.freeze([n.gauge,cell(34,46),cell(34,22),n.highBank]),
  toSafetyViaPost:Object.freeze([...SALT_TIDE_ROADS.gauge].reverse().concat(SALT_TIDE_ROADS.highBank.slice(1))),
  inheritedT0Shoulder:SALT_EAST_SHORE_AUTHOR.shoulderRetreat,
  highBankToHarbor:Object.freeze([...SALT_TIDE_ROADS.headland,...SALT_TIDE_ROADS.harbor.slice(1)]),
  originalHarborToIsland:SALT_TIDE_ROADS.stoneInspection,
  originalArchiveShore:SALT_EAST_SHORE_AUTHOR.headlandToArchive,
  reservations:Object.freeze([
    Object.freeze({key:'candidate-t3-service',foot:toGaugeShelf.at(-1)!,emptyCell:cell(39,49),approach:toGaugeShelf}),
    Object.freeze({key:'candidate-t6-freight-hold',foot:toHarborLayby.at(-1)!,emptyCell:cell(70,34),approach:toHarborLayby}),
  ]),
  serviceFixtures:Object.freeze([
    ...SALT_EAST_SHORE_AUTHOR.services,
    Object.freeze({key:'original-harbor-stamp-marker',foot:n.harbor,
      fixtures:Object.freeze([Object.freeze({at:SALT_BEACON_STORY_SITES.harborStamp,obj:516})])}),
  ]),
  originalStandingWater:SALT_STORY_WATER,
  wallBeforeBasin,
});

/** Two off-line dry recesses and a dry western rise. The original deep
 * basin, its separating rock, source amount and marker readings do not change. */
export function buildSaltHighBankMaintenanceAuthorScene() {
  const base=buildSaltEastShoreAuthorScene();
  if (base.width!==104 || base.height!==72 || base.engineSize!==104 || base.mapVersion!==SALT_EAST_SHORE_AUTHOR_MAP)
    throw Error('Unexpected Salt maintenance underlay');
  const [x,y]=SALT_STORY_WATER.at,i=y*base.engineSize+x,t=base.cells[i];
  if (t?.elev!==Elevation.DEEP || t.base!==BaseFluid.SHALLOW_WATER || t.floor!==0 || t.obj!==0 ||
      base.initialAmounts[i]!==SALT_STORY_WATER.amount) throw Error('Missing original Salt standing basin');
  const cells=withR2AuthorCoastPaving({...base,tiles:base.cells},[
    [33,29,35,43], // western dry rise, 45
    [37,48,39,50], // T3 empty service recess, 9
    [70,33,70,35], // T6 freight layby, only old inland rock, 3
  ],BaseFluid.GRASS,57);
  return Object.freeze({...base,mapVersion:SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP,underlay:SALT_EAST_SHORE_AUTHOR_MAP,cells});
}

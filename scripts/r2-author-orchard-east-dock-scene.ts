import { BaseFluid, Elevation } from '../shared/types/tile.ts';
import {
  ORCHARD_CHAPTER, ORCHARD_MAP, ORCHARD_NODES, ORCHARD_ROADS, ORCHARD_SITES,
  buildOrchardMillRaces, type OrchardCell,
} from '../server/src/world/chapters/orchard_valley_scene.ts';
import { withR2AuthorCoastPaving } from './r2-author-coast-paving.ts';

export const ORCHARD_EAST_DOCK_AUTHOR_MAP='orchard-valley-east-dock-shoulder-study@1';
const cell=(x: number,y: number): OrchardCell=>Object.freeze([x,y] as const);
const n=ORCHARD_NODES;
export const ORCHARD_EAST_DOCK_AUTHOR=Object.freeze({
  region:ORCHARD_CHAPTER,underlay:ORCHARD_MAP,mapVersion:ORCHARD_EAST_DOCK_AUTHOR_MAP,
  dock:n.ferry,hold:cell(38,14),closure:Object.freeze([cell(47,10)]),
  ordinaryRetreat:ORCHARD_ROADS.highReturn,
  shoulderRetreat:Object.freeze([n.ferry,cell(34,11),cell(38,11),cell(38,18),cell(34,18),
    ...ORCHARD_ROADS.highReturn.slice(1)]),
  farmRetreat:Object.freeze([...ORCHARD_ROADS.highOutbound].reverse()),
  services:Object.freeze([
    Object.freeze({key:'ferry-ledger',foot:n.ferry,fixtures:Object.freeze([ORCHARD_SITES.ferryLedger])}),
    Object.freeze({key:'farm-ledger',foot:n.farm,fixtures:Object.freeze([ORCHARD_SITES.farmLedger])}),
    Object.freeze({key:'west-mill-stations',foot:n.west,fixtures:Object.freeze([ORCHARD_SITES.westMill,ORCHARD_SITES.westScale])}),
    Object.freeze({key:'east-mill-stations',foot:n.east,fixtures:Object.freeze([ORCHARD_SITES.eastMill,ORCHARD_SITES.eastScale])}),
  ]),
});

/** Widen the eastern waiting bay away from the booked foot, joining the
 * same high dike. Neither edit nor reservation is made in an existing field. */
export function buildOrchardEastDockAuthorScene() {
  const base=buildOrchardMillRaces();
  if (base.width!==48 || base.height!==30 || base.engineSize!==48) throw Error('Unexpected Orchard coastal underlay');
  const cells=withR2AuthorCoastPaving(base,[[37,10,39,19],[36,17,36,19]],BaseFluid.GRASS,33);
  // Same initial amounts as the original native Orchard geometry. This
  // static water table never asserts a working brake, wheel or grain.
  const initialAmounts=Object.freeze(base.tiles.map(t=>t.elev===Elevation.DEEP?1000:0));
  return Object.freeze({
    width:base.width,height:base.height,engineSize:base.engineSize,cells,initialAmounts,
    mapVersion:ORCHARD_EAST_DOCK_AUTHOR_MAP,underlay:ORCHARD_MAP,fieldRevision:base.fieldRevision,
    millRevision:base.millRevision,
  });
}

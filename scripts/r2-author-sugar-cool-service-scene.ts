import { BaseFluid } from '../shared/types/tile.ts';
import {
  SUGAR_TIDE_CHAPTER, SUGAR_TIDE_MAP, SHOAL_NODES, SHOAL_ROADS, SHOAL_SITES,
  buildSugarTideShoalScene, type ShoalCell,
} from '../server/src/world/chapters/sugar_tide_shoal_scene.ts';
import { withR2AuthorCoastPaving } from './r2-author-coast-paving.ts';

export const SUGAR_COOL_RETURN_AUTHOR_MAP='sugar-tide-shoal-cool-outer-walk-study@1';
const cell=(x: number,y: number): ShoalCell=>Object.freeze([x,y] as const);
const n=SHOAL_NODES;
const behindStove=Object.freeze([n.receiving,cell(73,17),n.shade,cell(46,17)]);
const toDesk=Object.freeze([n.fork,cell(28,30),n.desk]);
const backToDock=Object.freeze([...SHOAL_ROADS.orchardQuay].reverse().slice(1));
export const SUGAR_COOL_RETURN_AUTHOR=Object.freeze({
  region:SUGAR_TIDE_CHAPTER,underlay:SUGAR_TIDE_MAP,mapVersion:SUGAR_COOL_RETURN_AUTHOR_MAP,
  dock:n.orchardQuay,hold:cell(36,20),closure:Object.freeze([cell(10,0),n.closedRidge,n.closedSail]),
  ordinaryRetreat:SHOAL_ROADS.orchardQuay,
  receivingViaOuterWalk:Object.freeze([...behindStove,cell(46,20),cell(28,20),...toDesk,...backToDock]),
  receivingViaOldShade:Object.freeze([...behindStove,n.oven,...toDesk,...backToDock]),
  receivingViaOldBackup:Object.freeze([n.receiving,cell(73,47),n.backup,cell(51,47),cell(51,27),
    n.oven,...toDesk,...backToDock]),
  forkToOvenWorkFoot:SHOAL_ROADS.oven,
  services:Object.freeze([
    Object.freeze({key:'dispatch',foot:n.desk,fixtures:Object.freeze([SHOAL_SITES.dispatch])}),
    Object.freeze({key:'low-gauge',foot:n.gauge,fixtures:Object.freeze([SHOAL_SITES.gauge])}),
    Object.freeze({key:'oven-fixture',foot:n.oven,fixtures:Object.freeze([SHOAL_SITES.oven])}),
    Object.freeze({key:'shade-sideline',foot:n.shade,fixtures:Object.freeze([SHOAL_SITES.shade])}),
    Object.freeze({key:'backup-sideline',foot:n.backup,fixtures:Object.freeze([SHOAL_SITES.backup])}),
    Object.freeze({key:'receiving-board',foot:n.receiving,fixtures:Object.freeze([SHOAL_SITES.receiving])}),
  ]),
});

/** Give the receiving side a northern dry return independent of the old
 * west-oven choke, without substituting for the original oven intake. */
export function buildSugarCoolReturnAuthorScene() {
  const base=buildSugarTideShoalScene();
  if (base.width!==88 || base.height!==64 || base.engineSize!==88) throw Error('Unexpected Sugar coastal underlay');
  const cells=withR2AuthorCoastPaving(base,[[27,19,29,24],[30,19,44,21]],BaseFluid.GOLD_SAND,63);
  const initialAmounts=new Array<number>(cells.length).fill(0);
  for(const {at:[x,y],amount} of base.initialWater) initialAmounts[y*base.engineSize+x]=amount;
  return Object.freeze({
    width:base.width,height:base.height,engineSize:base.engineSize,cells,initialAmounts:Object.freeze(initialAmounts),
    mapVersion:SUGAR_COOL_RETURN_AUTHOR_MAP,underlay:SUGAR_TIDE_MAP,
  });
}

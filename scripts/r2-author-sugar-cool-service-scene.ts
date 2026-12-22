import {
  SUGAR_TIDE_CHAPTER, SUGAR_TIDE_MAP, SHOAL_NODES, SHOAL_ROADS, SHOAL_SITES,
  type ShoalCell,
} from '../server/src/world/chapters/sugar_tide_shoal_scene.ts';
import { SUGAR_COOL_RETURN_AUTHOR_MAP } from '../server/src/world/chapters/sugar_tide_shoal_scene.ts';
export { SUGAR_COOL_RETURN_AUTHOR_MAP, buildSugarCoolReturnAuthorScene } from '../server/src/world/chapters/sugar_tide_shoal_scene.ts';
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

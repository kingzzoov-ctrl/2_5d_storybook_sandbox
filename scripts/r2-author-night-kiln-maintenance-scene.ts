import {
  NIGHT_KILN_CHAPTER, KILN_NODES, KILN_ROADS, KILN_SITES, KILN_EMPTY_SOCKET,
  KILN_PROBE_MARKS, type KilnCell,
} from '../server/src/world/chapters/night_kiln_scene.ts';
import {
  KILN_SHIFT_CRATE, KILN_SHIFT_CRATES,
} from '../server/src/world/chapters/night_kiln_shift_story_scene.ts';
import {
  KILN_ARCHIVE_EXIT, KILN_ARCHIVE_K9_MAP, KILN_ARCHIVE_WALK,
} from '../server/src/world/chapters/kiln_archive_case_scene.ts';
import { NIGHT_KILN_MAINTENANCE_AUTHOR_MAP } from '../server/src/world/chapters/kiln_archive_case_scene.ts';
export { NIGHT_KILN_MAINTENANCE_AUTHOR_MAP, buildNightKilnMaintenanceAuthorScene } from '../server/src/world/chapters/kiln_archive_case_scene.ts';
const cell=(x:number,y:number):KilnCell=>Object.freeze([x,y] as const);
const n=KILN_NODES;
const k3Shoulder=cell(46,29);
const toK3Shelf=Object.freeze([n.fork,cell(42,29),k3Shoulder,cell(46,27),cell(48,27)]);
const toK4Shelf=Object.freeze([n.retreat,cell(42,13),cell(42,11)]);
const toK7Layby=Object.freeze([n.east,cell(75,39),cell(78,39)]);
export const NIGHT_KILN_MAINTENANCE_AUTHOR=Object.freeze({
  region:NIGHT_KILN_CHAPTER, mapVersion:NIGHT_KILN_MAINTENANCE_AUTHOR_MAP, underlay:KILN_ARCHIVE_K9_MAP,
  originalFoot:n.fork, hold:cell(47,25),
  closure:Object.freeze([cell(14,8),n.closedCoast,n.closedDeep,n.closedSweets]),
  toSafety:KILN_ROADS.retreat,
  // This route bypasses the three original y=27 centre/shoulder cells.
  toSafetyShoulder:Object.freeze([n.fork,cell(42,29),k3Shoulder,cell(46,24),cell(42,24),
    cell(42,13),n.retreat]),
  toSafetyViaMarket:Object.freeze([...KILN_ROADS.fork].reverse().concat([...KILN_ROADS.returnHigh].reverse().slice(1))),
  marketToShallow:KILN_ROADS.fork,
  dryShallowToEast:KILN_ROADS.protectedEast,
  retreatToArchive:KILN_ROADS.archive,originalArchiveSide:KILN_ARCHIVE_WALK,
  reservations:Object.freeze([
    Object.freeze({key:'candidate-k3-service',foot:toK3Shelf.at(-1)!,emptyCell:cell(49,27),approach:toK3Shelf}),
    Object.freeze({key:'candidate-k4-service',foot:toK4Shelf.at(-1)!,emptyCell:cell(42,10),approach:toK4Shelf}),
    Object.freeze({key:'candidate-k7-freight-hold',foot:toK7Layby.at(-1)!,emptyCell:cell(78,38),approach:toK7Layby}),
  ]),
  serviceFixtures:Object.freeze([
    Object.freeze({key:'loan-desk',foot:n.market,fixtures:Object.freeze([KILN_SITES.loanDesk])}),
    Object.freeze({key:'original-rehearsal-footprints',foot:n.fork,
      fixtures:Object.freeze([KILN_SITES.darkMarker,KILN_SITES.testLever])}),
    Object.freeze({key:'retreat-markers',foot:n.retreat,
      fixtures:Object.freeze([KILN_SITES.retreatLamp,KILN_SITES.retreatSign])}),
    Object.freeze({key:'west-check-marker',foot:n.west,fixtures:Object.freeze([KILN_SITES.westCheck])}),
    Object.freeze({key:'east-check-marker',foot:n.east,fixtures:Object.freeze([KILN_SITES.eastCheck])}),
    Object.freeze({key:'original-forecourt-side-marker',foot:KILN_ARCHIVE_EXIT.anchor,
      fixtures:Object.freeze([KILN_ARCHIVE_EXIT])}),
  ]),
  preservedEmptyCratePads:Object.freeze([...KILN_SHIFT_CRATES.rack,...KILN_SHIFT_CRATES.east]),
  preservedStockProps:Object.freeze(KILN_SHIFT_CRATES.stock.map(at=>Object.freeze({at,obj:KILN_SHIFT_CRATE}))),
  preservedEmptySocket:KILN_EMPTY_SOCKET,
  preservedRehearsalMarkers:KILN_PROBE_MARKS,
});

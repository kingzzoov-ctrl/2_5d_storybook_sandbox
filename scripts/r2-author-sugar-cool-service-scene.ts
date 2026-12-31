import {
  SUGAR_TIDE_CHAPTER, SUGAR_TIDE_MAP, SHOAL_NODES, SHOAL_ROADS, SHOAL_SITES,
  type ShoalCell,
} from '../server/src/world/chapters/sugar_tide_shoal_scene.ts';
import { SUGAR_COOL_RETURN_AUTHOR_MAP } from '../server/src/world/chapters/sugar_tide_shoal_scene.ts';
import { BaseFluid, Elevation } from '../shared/types/tile.ts';
import { buildSugarTideDualGaugeAuthorScene } from './r2-author-sugar-dual-gauge-scene.ts';
import { loadR2AuthorNativeGrid, r2AuthorFoot } from './r2-author-terrain-native.ts';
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

/** Explicit, separate author study. The old coast selector stays unchanged.
 * Load only the existing read-only author grid, with no actor, tick or save.
 * Its initial standing water and dry legs are not observations by a player.
 */
export function buildSugarTideDualGaugeAuthorPacket() {
  const scene = buildSugarTideDualGaugeAuthorScene();
  const grid = loadR2AuthorNativeGrid(scene, {
    mapVersion: scene.mapVersion, region: SUGAR_TIDE_CHAPTER, biome: 'DESSERT', seed: 751,
  });
  if (![cell(10, 0), n.closedRidge, n.closedSail].every(grid.closedRockAt)) {
    throw new Error('Sugar dual-gauge author study must retain the original closures');
  }
  const { lowTray, northCatch } = scene.sites;
  const forkBend = cell(28, 30), lowBend = cell(28, 35), trayBend = cell(46, 30);
  const firstLook = [n.desk, forkBend, n.fork, lowBend, n.gauge];
  const approachLowTray = [n.gauge, lowBend, n.fork, n.oven, trayBend, lowTray.foot];
  const retreatLowTray = [lowTray.foot, trayBend, n.oven, n.fork, forkBend, n.desk];
  const approachNorthCatch = [n.desk, cell(18, 30), cell(18, 28), northCatch.foot];
  const leg = (route: readonly ShoalCell[]) => {
    const centerline = grid.readDryWalk(route, BaseFluid.GOLD_SAND);
    if (!centerline) throw new Error('Sugar author route lost its actual dry centers');
    return Object.freeze({ centerline, edges: centerline.length - 1 });
  };
  const gaugeGeometry = (site: typeof lowTray | typeof northCatch) => {
    const post = grid.cellAt(...site.fixture), water = grid.cellAt(...site.sample);
    const amountAtInstall = grid.amountAt(...site.sample);
    const expectedDepth = site.key === 'old-calibration-tray' ? Elevation.GROUND : Elevation.DEEP;
    // Source and post placement only: the north rim blocks direct sight to the water.
    // A future authorized instrument must obtain its own source observation.
    if (post?.obj !== 516 || post.elev !== Elevation.GROUND || post.base !== BaseFluid.GOLD_SAND ||
        post.floor !== 2 || grid.amountAt(...site.fixture) !== 0 || water?.base !== BaseFluid.SHALLOW_WATER ||
        water.elev !== expectedDepth || water.obj !== 0 || amountAtInstall !== site.initialAmount) {
      throw new Error('Sugar author gauge did not project its own fixture and initial FLV');
    }
    return Object.freeze({ site, standingFoot: r2AuthorFoot(site.foot), amountAtInstall });
  };
  return Object.freeze({
    scene, objective: 'compare-cold-routes' as const, state: 'author-geometry-only' as const,
    originalLowLook: Object.freeze({ site: SHOAL_SITES.gauge, route: leg(firstLook), measuresWater: false as const }),
    lowTray: Object.freeze({ ...gaugeGeometry(lowTray), approach: leg(approachLowTray), retreat: leg(retreatLowTray) }),
    northCatch: Object.freeze({ ...gaugeGeometry(northCatch), approach: leg(approachNorthCatch),
      retreat: leg([...approachNorthCatch].reverse()) }),
    // Physical original props, not a lit oven, a protected roof, a lot or a signed receipt.
    separateLocalWorkFixtures: Object.freeze({
      oven: SHOAL_SITES.oven, northShelf: SHOAL_SITES.shade, receiving: SHOAL_SITES.receiving,
    }),
  });
}

import { BaseFluid } from '../shared/types/tile.ts';
import {
  SALT_TIDE_CHAPTER, SALT_TIDE_NODES, SALT_TIDE_ROADS, SALT_TIDE_SITES, type SaltTideCell,
} from '../server/src/world/chapters/salt_tide_strait_scene.ts';
import {
  SALT_ARCHIVE_CUT, SALT_ARCHIVE_LANDING_MAP, SALT_ARCHIVE_POST, SALT_ARCHIVE_WALK, buildSaltArchiveLandingScene,
} from '../server/src/world/chapters/salt_archive_landing_scene.ts';
import { SALT_STORY_WATER } from '../server/src/world/chapters/salt_tide_beacon_story_scene.ts';
import { withR2AuthorCoastPaving } from './r2-author-coast-paving.ts';

export const SALT_EAST_SHORE_AUTHOR_MAP='salt-tide-strait-east-bank-shoulder-study@1';
const cell=(x: number,y: number): SaltTideCell=>Object.freeze([x,y] as const);
const n=SALT_TIDE_NODES;
export const SALT_EAST_SHORE_AUTHOR=Object.freeze({
  region:SALT_TIDE_CHAPTER,underlay:SALT_ARCHIVE_LANDING_MAP,mapVersion:SALT_EAST_SHORE_AUTHOR_MAP,
  dock:n.riverBank,hold:cell(18,34),closure:Object.freeze([cell(0,35),n.cloudClosed,n.arenaClosed]),
  ordinaryRetreat:SALT_TIDE_ROADS.riverBank,
  shoulderRetreat:Object.freeze([n.riverBank,cell(18,35),cell(18,32),cell(25,32),n.post]),
  postToHighBank:SALT_TIDE_ROADS.highBank,postToGauge:SALT_TIDE_ROADS.gauge,
  gaugeToHighBank:SALT_TIDE_ROADS.gaugeRetreat,
  headlandToArchive:SALT_ARCHIVE_WALK,
  services:Object.freeze([
    Object.freeze({key:'post-notice',foot:n.post,fixtures:Object.freeze([SALT_TIDE_SITES.notice])}),
    Object.freeze({key:'basin-gauge',foot:n.gauge,fixtures:Object.freeze([SALT_TIDE_SITES.gauge])}),
    Object.freeze({key:'high-bank-mark',foot:n.highBank,fixtures:Object.freeze([SALT_TIDE_SITES.highBank])}),
    Object.freeze({key:'headland-marker',foot:n.headland,fixtures:Object.freeze([SALT_TIDE_SITES.headland])}),
    Object.freeze({key:'archive-shore-notice',foot:SALT_ARCHIVE_CUT,fixtures:Object.freeze([SALT_ARCHIVE_POST])}),
  ]),
});

/** One stable Salt map can retain the already-authored T10 interior dry
 * path; the added eastern local walk cannot mount a ferry or an archive gate. */
export function buildSaltEastShoreAuthorScene() {
  const base=buildSaltArchiveLandingScene();
  if (base.width!==104 || base.height!==72 || base.engineSize!==104 || base.mapVersion!==SALT_ARCHIVE_LANDING_MAP)
    throw Error('Unexpected Salt coastal underlay');
  const cells=withR2AuthorCoastPaving(base,[[13,34,19,36],[17,31,19,33],[20,31,23,33]],BaseFluid.GRASS,42);
  const initialAmounts=new Array<number>(cells.length).fill(0);
  const [x,y]=SALT_STORY_WATER.at;
  initialAmounts[y*base.engineSize+x]=SALT_STORY_WATER.amount;
  return Object.freeze({
    width:base.width,height:base.height,engineSize:base.engineSize,cells,initialAmounts:Object.freeze(initialAmounts),
    mapVersion:SALT_EAST_SHORE_AUTHOR_MAP,underlay:SALT_ARCHIVE_LANDING_MAP,
  });
}

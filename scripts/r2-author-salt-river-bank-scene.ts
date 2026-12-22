import {
  SALT_TIDE_CHAPTER, SALT_TIDE_NODES, SALT_TIDE_ROADS, SALT_TIDE_SITES, type SaltTideCell,
} from '../server/src/world/chapters/salt_tide_strait_scene.ts';
import {
  SALT_ARCHIVE_CUT, SALT_ARCHIVE_LANDING_MAP, SALT_ARCHIVE_POST, SALT_ARCHIVE_WALK,
} from '../server/src/world/chapters/salt_archive_landing_scene.ts';
import { SALT_EAST_SHORE_AUTHOR_MAP } from '../server/src/world/chapters/salt_archive_landing_scene.ts';
export { SALT_EAST_SHORE_AUTHOR_MAP, buildSaltEastShoreAuthorScene } from '../server/src/world/chapters/salt_archive_landing_scene.ts';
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

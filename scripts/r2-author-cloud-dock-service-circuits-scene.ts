import { BaseFluid } from '../shared/types/tile.ts';
import {
  buildCloudCableIslesScene, CLOUD_DOCK_CHAPTER, CLOUD_DOCK_MAP, CLOUD_DOCK_NODES, CLOUD_DOCK_ROADS,
  CLOUD_DOCK_SITES, CLOUD_WIND_SCREEN,
} from '../server/src/world/chapters/cloud_cable_isles_scene.ts';
import { withR2AuthorCoastPaving } from './r2-author-coast-paving.ts';
import {
  authoredLateCell as c, authoredLateLine as line, authoredLateFixture as fixture,
  authoredLateReserve as reserve, type R2LateTerrainDraft,
} from './r2-author-late-terrain-data.ts';

export const CLOUD_DOCK_SERVICE_CIRCUITS_MAP='cloud-cable-isles-dry-service-circuits-study@1';

export function buildR2CloudDockServiceCircuits(): R2LateTerrainDraft {
  const base=buildCloudCableIslesScene(), n=CLOUD_DOCK_NODES;
  if(base.width!==64||base.height!==40||base.engineSize!==64) throw Error('Cloud dock service underlay changed');
  // The old two spine routes stay where they were. The two new arcs avoid
  // their respective local cuts and do not reach an edge or a closed anchor.
  const cells=withR2AuthorCoastPaving(base,[[6,10,11,11],[49,20,53,21]],BaseFluid.GRASS,22);
  const westWait=c(8,11), eastWait=c(53,21), leeCheck=c(49,24);
  return {
    region:CLOUD_DOCK_CHAPTER,mapVersion:CLOUD_DOCK_SERVICE_CIRCUITS_MAP,underlay:CLOUD_DOCK_MAP,
    layout:{width:base.width,height:base.height,engineSize:base.engineSize,cells},
    closedEdge:n.closedDescent,addedDryCells:22,carriedUnderlays:[],
    primary:line('wind-arrival-to-windward-original',6,CLOUD_DOCK_ROADS.windEntry),
    alternate:line('wind-arrival-to-windward-north-arc',14,[n.windEntry,c(6,10),c(10,10),c(10,14),n.windDock],
      [c(9,13),c(9,14),c(9,15)]),
    local:[
      line('windward-to-lee-original-backbone',46,CLOUD_DOCK_ROADS.guardedBackbone),
      line('windward-to-lee-original-sheltered',56,CLOUD_DOCK_ROADS.shelteredWalk),
      line('lee-work-foot-to-east-apron-original',5,[leeCheck,n.leeEntry]),
      line('lee-work-foot-to-east-apron-upper-arc',11,[leeCheck,c(50,24),c(50,21),c(52,21),c(52,24),n.leeEntry],
        [c(51,23),c(51,24),c(51,25)]),
    ],
    waiting:[{id:'windward-local-wait',from:c(8,10),cell:westWait},
      {id:'lee-local-wait',from:c(52,21),cell:eastWait}],
    reserves:[
      reserve('windward-local-service-reserve',[c(10,11),c(11,11)],c(11,10)),
      reserve('lee-local-service-reserve',[c(52,21),c(52,20)],c(53,20)),
    ],
    fixtures:Object.entries(CLOUD_DOCK_SITES).map(([id,s])=>fixture(id,s.at,s.obj)),
    closed:[n.closedDescent,n.closedWhale,CLOUD_WIND_SCREEN,c(9,12),c(51,22),c(51,26)],
  };
}

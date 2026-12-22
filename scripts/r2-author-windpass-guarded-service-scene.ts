import { BaseFluid } from '../shared/types/tile.ts';
import { WINDPASS_CHAPTER, WINDPASS_NODES, WINDPASS_ROADS } from '../server/src/world/chapters/crimson_windpass_scene.ts';
import {
  buildWindCloudPassageScene, WIND_CLOUD_GRATE, WIND_CLOUD_PASSAGE_MAP, WIND_CLOUD_PATHS,
  WIND_CLOUD_SITES, WIND_CLOUD_W8,
} from '../server/src/world/chapters/wind_cloud_passage_scene.ts';
import {
  buildCrimsonWindpassCreekApproachScene, WINDPASS_CREEK_APPROACH, WINDPASS_CREEK_APPROACH_MAP,
} from './r2-author-crimson-windpass-creek-approach-scene.ts';
import { withR2AuthorCoastPaving } from './r2-author-coast-paving.ts';
import {
  authoredLateCell as c, authoredLateLine as line, authoredLateFixture as fixture,
  authoredLateReserve as reserve, type R2LateTerrainDraft,
} from './r2-author-late-terrain-data.ts';

export const WINDPASS_GUARDED_SERVICE_MAP='crimson-windpass-guarded-service-study@1';

export function buildR2WindpassGuardedService(): R2LateTerrainDraft {
  const base=buildWindCloudPassageScene(), approach=buildCrimsonWindpassCreekApproachScene();
  if(base.width!==80||base.height!==64||base.engineSize!==80||
      approach.width!==base.width||approach.height!==base.height||approach.engineSize!==base.engineSize||
      approach.mapVersion!==WINDPASS_CREEK_APPROACH_MAP||approach.tiles.length!==base.tiles.length)
    throw Error('Windpass service underlay changed');
  // Use #514's three cut-around cells. The six local service cells are
  // confined to the east of the existing W8 standing foot, not a new threshold.
  const paved=withR2AuthorCoastPaving(base,[[62,15,62,17],[70,15,72,16],[17,58,19,61]],BaseFluid.GRASS,21);
  const cells=paved.slice();
  // Carry the exact already-authored #756 W0 approach into this separate
  // layout. Require the W8 extension not to have altered any of these cells.
  for(let y=58;y<=61;y++) for(let x=17;x<=19;x++){
    const i=y*base.engineSize+x, a=approach.tiles[i]!, wanted=paved[i]!;
    if(a.elev!==wanted.elev||a.base!==wanted.base||a.obj!==wanted.obj||
        a.floor!==wanted.floor||a.wire!==wanted.wire||a.meta!==wanted.meta)
      throw Error('Windpass original W0 approach changed at '+x+','+y);
    cells[i]=a;
  }
  const w=WINDPASS_NODES, w8=WIND_CLOUD_W8, {staging}=WINDPASS_CREEK_APPROACH;
  const stop=c(70,15);
  return {
    region:WINDPASS_CHAPTER,mapVersion:WINDPASS_GUARDED_SERVICE_MAP,underlay:WIND_CLOUD_PASSAGE_MAP,
    layout:{width:base.width,height:base.height,engineSize:base.engineSize,cells:Object.freeze(cells)},
    closedEdge:WIND_CLOUD_GRATE.cells[1]!, addedDryCells:9, carriedUnderlays:[WINDPASS_CREEK_APPROACH_MAP],
    primary:line('w8-to-w5-original-shelter',25,[...WIND_CLOUD_PATHS.shelter].reverse()),
    alternate:line('w8-to-w5-guarded-shoulder',29,
      [w8,c(70,10),c(60,10),c(60,15),c(62,15),c(62,17),c(60,17),c(60,20),w.upper],
      [c(59,16),c(60,16),c(61,16)]),
    local:[
      line('creek-staging-to-w5',81,[staging,...WINDPASS_ROADS.creek,...WINDPASS_ROADS.bath.slice(1),
        ...WINDPASS_ROADS.exterior.slice(1)]),
    ],
    waiting:[{id:'w8-local-wait',from:w8,cell:stop}],
    reserves:[reserve('w8-dry-service-reserve',[stop,c(70,16),c(71,16)],c(72,16))],
    fixtures:Object.entries(WIND_CLOUD_SITES).map(([id,s])=>fixture(id,s.at,s.obj)),
    closed:[...WIND_CLOUD_GRATE.cells,w.closedBridge,w.closedShrine,c(62,14),c(62,18),
      c(63,14),c(63,15),c(63,16),c(63,17),c(63,18),c(18,62),c(18,63)],
  };
}

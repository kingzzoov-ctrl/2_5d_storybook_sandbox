import {
  ARCHIVE_CHAPTER, ARCHIVE_NODES, ARCHIVE_ROADS, ARCHIVE_SCREEN,
} from '../server/src/world/chapters/clockwork_archive_scene.ts';
import {
  buildArchiveFoyerServiceCircuitLayout, ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP, CLOCKWORK_CASE_RELAY_MAP, RELAY_PADS,
} from '../server/src/world/chapters/kiln_archive_case_scene.ts';
import {
  authoredLateCell as c, authoredLateLine as line,
  authoredLateReserve as reserve, type R2LateTerrainDraft,
} from './r2-author-late-terrain-data.ts';

export { ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP } from '../server/src/world/chapters/kiln_archive_case_scene.ts';

export function buildR2ArchiveFoyerServiceCircuit(): R2LateTerrainDraft {
  const base=buildArchiveFoyerServiceCircuitLayout(), n=ARCHIVE_NODES, p=RELAY_PADS;
  const {cells,retained:originalFixtures}=base;
  const oldChoke=[p.throat,c(44,26),c(45,26)];
  const turn=c(38,30), hallTail=ARCHIVE_ROADS.protectedReturn.slice(1), wait=c(40,31);
  return {
    region:ARCHIVE_CHAPTER,mapVersion:ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP,underlay:CLOCKWORK_CASE_RELAY_MAP,
    layout:{width:base.width,height:base.height,engineSize:base.engineSize,cells},
    closedEdge:n.closedDial,addedDryCells:21,carriedUnderlays:[],
    primary:line('south-terminal-to-public-foyer-original',49,[p.south,c(56,26),p.source,n.relay,...hallTail]),
    alternate:line('south-terminal-to-public-foyer-south-circuit',51,
      [p.south,c(56,30),turn,c(38,26),...hallTail],oldChoke),
    local:[
      line('source-to-public-foyer-south-circuit',44,[p.source,c(46,30),turn,c(38,26),...hallTail],oldChoke),
      line('p0-original-to-public-foyer',17,ARCHIVE_ROADS.freight),
      line('p1-original-to-public-foyer',17,ARCHIVE_ROADS.landing),
    ],
    waiting:[{id:'south-local-wait',from:c(40,30),cell:wait}],
    reserves:[reserve('south-local-service-reserve',[c(42,30),c(42,31)],c(43,31))],
    fixtures:originalFixtures,
    closed:[n.closedDial,ARCHIVE_SCREEN,c(43,25),c(44,25),c(45,25),c(43,27),c(44,27),c(45,27),
      ...Array.from({length:24},(_,i)=>c(37+i,32)),...Array.from({length:10},(_,i)=>c(61,22+i))],
  };
}

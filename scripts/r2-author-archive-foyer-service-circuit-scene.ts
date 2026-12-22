import { BaseFluid } from '../shared/types/tile.ts';
import {
  ARCHIVE_CHAPTER, ARCHIVE_NODES, ARCHIVE_ROADS, ARCHIVE_SCREEN, ARCHIVE_SITES,
} from '../server/src/world/chapters/clockwork_archive_scene.ts';
import { CASE_SITES } from '../server/src/world/chapters/kiln_archive_case_scene.ts';
import {
  buildClockworkCaseRelayScene, CLOCKWORK_CASE_RELAY_MAP, RELAY_PADS,
} from '../server/src/sim/r2_clockwork_archive_relay_gallery.ts';
import { withR2AuthorCoastPaving } from './r2-author-coast-paving.ts';
import {
  authoredLateCell as c, authoredLateLine as line, authoredLateFixture as fixture,
  authoredLateReserve as reserve, type R2LateTerrainDraft,
} from './r2-author-late-terrain-data.ts';

export const ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP='clockwork-archive-foyer-south-service-study@1';

export function buildR2ArchiveFoyerServiceCircuit(): R2LateTerrainDraft {
  const base=buildClockworkCaseRelayScene(), n=ARCHIVE_NODES, p=RELAY_PADS;
  if(base.mapVersion!==CLOCKWORK_CASE_RELAY_MAP||base.width!==64||base.height!==40||base.engineSize!==64)
    throw Error('Archive service underlay changed');
  const originalFixtures=[
    ...Object.entries(ARCHIVE_SITES).map(([id,s])=>fixture(id,s.pos,s.obj)),
    ...Object.entries(CASE_SITES).map(([id,s])=>fixture('case-'+id,s.at,s.obj)),
    fixture('relay-source',c(46,25),502),fixture('relay-breaker',c(51,25),516),
    fixture('relay-north',c(57,23),522),fixture('relay-south',c(57,29),522),
  ];
  const rectangles=[[37,29,39,29],[37,30,45,31]] as const;
  // Each added cell centre is over 2.35 cells from every original fixture
  // centre. This says nothing about offsets within a cell or live contact.
  for(const [left,top,right,bottom] of rectangles)
    for(let y=top;y<=bottom;y++) for(let x=left;x<=right;x++)
      if(originalFixtures.some(s=>Math.hypot(s.at[0]-x,s.at[1]-y)<=2.35))
        throw Error('Archive service lane cannot add a device contact cell');
  const cells=withR2AuthorCoastPaving(base,rectangles,BaseFluid.GRASS,21);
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

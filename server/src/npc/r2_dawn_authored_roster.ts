import { R2_REGION_CONTENT_REVISION, R2_REGION_NAMESPACE } from '../world/r2_production_regions.ts';
import {
  DAWN_TOWN_CHAPTER, DAWN_TOWN_NODES, DAWN_TOWN_ROADS, DAWN_TOWN_SITES, DAWN_TOWN_VERSION,
  type DawnTownCell,
} from '../world/chapters/dawn_town_scene.ts';

export interface R2DawnAuthoredResidentCandidate {
  readonly candidatePersonId: string;
  readonly displayName: string;
  readonly proposedInitialStage: 'ADULT';
  readonly roleKey: 'dawn-town:dawn-council-guide';
  readonly fixedStepKey: 'dawn-town:empty-bucket';
  readonly publicShift: Readonly<{
    anchorId: 'fountain';
    residentFoot: DawnTownCell;
    suggestedInspectFoot: DawnTownCell;
    approachWaypoints: readonly DawnTownCell[];
    proposedPeriod: 'morning';
    clock: 'same-frame-native-world-hour';
    requiresCurrentNativeBody: true;
  }>;
  readonly absence: Readonly<{
    publicBriefing: typeof DAWN_TOWN_SITES.briefing;
    blocksChapter: false;
  }>;
}

export interface R2DawnAuthoredRosterReview {
  readonly status: 'pending-content-approval';
  readonly worldNamespace: typeof R2_REGION_NAMESPACE;
  readonly contentRevision: typeof R2_REGION_CONTENT_REVISION;
  readonly regionKey: typeof DAWN_TOWN_CHAPTER;
  readonly mapVersion: typeof DAWN_TOWN_VERSION;
  readonly candidates: readonly [R2DawnAuthoredResidentCandidate];
}

/** Authoring input only. A rehearsal ID is not a reserved native ID.
 * This supplies no NpcDef, home, spawn, appointment, or granted shift.
 * A loader needs separately approved native definitions and a verified writer.
 * The host must verify the current shift, real dry footing, and reach;
 * neither the proposed time of day nor the waypoint list establishes presence.
 * The existing briefing remains usable without a resident. */
export const R2_DAWN_AUTHORED_ROSTER_REVIEW = Object.freeze({
  status: 'pending-content-approval',
  worldNamespace: R2_REGION_NAMESPACE,
  contentRevision: R2_REGION_CONTENT_REVISION,
  regionKey: DAWN_TOWN_CHAPTER,
  mapVersion: DAWN_TOWN_VERSION,
  candidates: Object.freeze([
    Object.freeze({
      candidatePersonId: 'r2-dawn-town-aling',
      displayName: '阿岭',
      proposedInitialStage: 'ADULT',
      roleKey: 'dawn-town:dawn-council-guide',
      fixedStepKey: 'dawn-town:empty-bucket',
      publicShift: Object.freeze({
        anchorId: 'fountain',
        residentFoot: DAWN_TOWN_NODES.fountain,
        suggestedInspectFoot: Object.freeze([9, 10] as const),
        approachWaypoints: DAWN_TOWN_ROADS.gate,
        proposedPeriod: 'morning',
        clock: 'same-frame-native-world-hour',
        requiresCurrentNativeBody: true,
      } as const),
      absence: Object.freeze({ publicBriefing: DAWN_TOWN_SITES.briefing, blocksChapter: false } as const),
    } as const),
  ] as const),
} satisfies R2DawnAuthoredRosterReview);

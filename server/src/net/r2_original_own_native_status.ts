/** One descriptive read on an already published original player. Never an
 * actor, action permission, room ID, transport handle or saved-world proof. */
import type { OriginalFirstChapterFrame } from '../../../shared/types/r2_original_first_chapter_view.ts';
import type { OriginalCreekWorkingMeterGuideState } from '../../../shared/types/r2_original_creek_working_meter_guide.ts';
import type { OriginalWestRoundTripSceneObservation } from '../../../shared/types/r2_original_west_round_trip.ts';

export type OriginalOwnFormalRegion='dawn-town'|'creek-bay';
export type OriginalNativeOwnRegionSnapshot=Readonly<{
  region:OriginalOwnFormalRegion;mapRevision:string;visit:number;
  tick:number;frame:number;pose:Readonly<{x:number;y:number;z:number}>;
  condition:'alive'|'downed';
}>;
export type OriginalOwnFormalLiveStatus=Readonly<{
  status:'own-original-live-state';where:OriginalNativeOwnRegionSnapshot;
  ownChapter:OriginalFirstChapterFrame['current'];
}>;
/** Retained solely in the synchronous server read turn, never in a status. */
export type OriginalCreekMeterGuideObservation=Readonly<{
  state:OriginalCreekWorkingMeterGuideState;
  current():boolean;
}>;
export type OriginalOwnFormalStatusObservation=Readonly<{
  value:OriginalNativeOwnRegionSnapshot;
  current():boolean;
  /** Only the selected original Creek visit; does not read or change water proof. */
  readCreekMeterGuide?():OriginalCreekMeterGuideObservation|null;
  /** Genuine current first WEST visit board, no movement or permissions. */
  readOriginalWestRoundTripScene?():OriginalWestRoundTripSceneObservation|null;
}>;

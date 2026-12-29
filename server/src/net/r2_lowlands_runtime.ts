/** Server-only assembly of the working Dawn / Creek route. The caller already
 * verifies admissions; this assembly opens no sockets and creates no credential. */
import { pinOrchardFoot } from './r2_orchard_foot.ts';
import { randomUUID } from 'node:crypto';
import { RoomRuntime, type TrustedVisitLanding } from './room.ts';
import { decodePacket,PacketOp,quantizePos,dequantizePos } from '../../../shared/net/delta.ts';
import { EntityKind } from '../../../shared/types/wire.ts';
import { captureOriginalOrchardHighBankAxes } from '../world/r2_original_orchard_high_bank_axes.ts';
import type { OriginalCreekMeterGuideObservation,OriginalOwnFormalRegion,OriginalOwnFormalStatusObservation } from './r2_original_own_native_status.ts';
import { DAWN_CREEK_THRESHOLDS as originalWest } from '../../../shared/world/r2_dawn_creek_thresholds.ts';
import type { OriginalWestRoundTripScene,OriginalWestRoundTripSceneObservation,OriginalWestObservationMark,OriginalWestObservationStatus } from '../../../shared/types/r2_original_west_round_trip.ts';
import { ORIGINAL_CREEK_OWN_D2_POST,originalCreekD2Action,type OriginalCreekD2Action } from '../../../shared/types/r2_original_creek_own_d2_post.ts';
import { bindOriginalCreekOwnD2Driver,type CreekOwnD2NativeReply,type CreekOwnD2NativeAnswer } from '../quests/r2_creek_original_own_d2_driver.ts';
import { isActualOriginalD2ConnectionAuthority,isActualOriginalD2ConnectionInvocation,
  isActualOriginalD2ConnectionObservation } from './r2_lowlands_connections.ts';
import type { OriginalCreekWorkingMeterGuideState } from '../../../shared/types/r2_original_creek_working_meter_guide.ts';
import { ORCHARD_DAY_SHIFTS } from './r2_orchard_shifts.ts';
import { isActualNewOriginalJReserveReply,ORCHARD_FIRST_GRAIN_RESERVATION } from './r2_orchard_j_reservation.ts';
import { r2RegionalResidentLifeFor } from '../npc/r2_regional_resident_life_content.ts';
import { ORCHARD_FIRST_ROSTER } from './r2_orchard_first_roster.ts';
import { isOrchardRoster, mountOrchardResidents, type OrchardRoster } from './r2_orchard_residents.ts';
import { bindOrchardMills } from './r2_orchard_mills.ts';
import { bindNativeOrchardMillProduct, ORCHARD_NATIVE_FIRST_MILL } from './r2_orchard_native_mill_product.ts';
import { bindOriginalOrchardMillInventory, bindOriginalOrchardKInventory } from './r2_orchard_mill_inventory_scope.ts';
import { bindOriginalOrchardK, ORCHARD_NATIVE_K } from './r2_orchard_native_k_custody.ts';
import { bindOriginalKDrySeal, ORIGINAL_PRIVATE_ORCHARD_K_DRY_SEAL,
  type OriginalKDryRoot } from './r2_original_orchard_k_dry_seal.ts';
import { bindOrchardTerraces, type OrchardObservationHost } from './r2_orchard_terraces.ts';
import { bindOrchardFirstWheat } from './r2_orchard_first_wheat.ts';
import { bindLowlandsWriters } from './r2_lowlands_writer.ts';
import { claimFreshCreekKilnSouthAllocation,type FreshCreekKilnSouthAllocation } from './r2_lowlands_creek_kiln_allocation.ts';
import { CREEK_KILN_SOUTH_FIRST_LOOP,CREEK_KILN_SOUTH_LANDINGS,KILN_SOUTH_LANDING_MAP } from './r2_lowlands_creek_kiln_terrain.ts';
import { bindCreekKilnSouthFirstLoop } from './r2_creek_kiln_south_first_loop.ts';
import { installPrivateCreekKilnSouthNativeRoom } from './r2_lowlands_creek_kiln_room.ts';
import {
  createRoom, getRoom, listRoomChunkCoords, loadChunkCells, loadChunkRoofs, loadReconnectSnapshot, loadWorldState,
  MIGRATION_BASELINE_NAME, MIGRATION_BASELINE_VERSION, observePlayerLedger, RoomRole, RoomStatus, setRoomStatus,
} from '../db/repo.ts';
import {
  R2_PRIVATE_REGIONAL_WORKSHOP_MARKER, claimFreshR2CreekPairAllocation, claimFreshR2DawnResidentAllocation,
  claimFreshR2TerrainAllocation, hasOriginalNodeSqliteAdapter, isPrivateFreshDawnResidentSource,
  assertNotK8T1DryAllocationForOldLowlands, mustHoldOriginalFormalLowlandsOutsideService, originalFormalClaimIsCurrent, SqliteDb,
  readOriginalNodeSqliteNativeTransactionActive,isOriginalFormalD2NativeRaw,isOriginalFormalD2SelectedRaw,
  type FormalOriginalFileProof,type FreshR2CreekPairAllocation,type FreshR2DawnResidentAllocation,type FreshR2TerrainAllocation,type SqlConnection,
} from '../db/driver.sqlite.ts';
import { buildOriginalFormalRoomPair,buildWithOriginalFormalRoomClock,originalFormalReservationIsCurrent,
  type OriginalFormalRoomConstruction } from './r2_original_formal_install_window.ts';
import { originalFormalMiddlewareIsCurrent,originalFormalMiddlewarePolicy,type OriginalFormalSelectedMiddleware } from './r2_lowlands_trusted_upgrade_bridge.ts';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';
import { DAWN_NATIVE_RESIDENTS_EDITION, isDawnNativeRoster, mountDawnNativeResidents, type DawnNativeRoster }
  from './r2_dawn_residents.ts';
import { CHUNK_W, chunkKey, encodeRoofRle } from '../world/chunk.ts';
import { FluidKind, packFluidAmounts } from '../world/fluid.ts';
import { exactOriginalCreekWitnessTable, pinOriginalCreekWitnessFile } from '../db/r2_native_creek_witness_schema.ts';
import { canEnter,isSolidObj } from '../../../shared/world/passable.ts';
import { losBlocked } from '../world/vision.ts';
import {
  buildCrimsonWindpassCreekApproachScene, WINDPASS_CHAPTER, WINDPASS_CREEK_APPROACH, WINDPASS_CREEK_APPROACH_MAP, WINDPASS_NODES,
  WINDPASS_ROADS,WINDPASS_SITES,
} from '../world/chapters/crimson_windpass_scene.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { BaseFluid, Elevation, packTile } from '../../../shared/types/tile.ts';
import { BodyState,RADIUS_PLAYER,type DynamicBody } from '../../../shared/types/physics.ts';
import { approach,gateAt,dryBankPaths,type LowlandsArea as Area } from './r2_lowlands_gates.ts';
import { ORCHARD_MILL_RACES, buildOrchardMillRaces, FIRST_WHEAT, buildOrchardHighBank, ORCHARD_FIELDS, ORCHARD_NODES, ORCHARD_SITES, ORCHARD_PLOTS, buildOrchardValleyScene, ORCHARD_MAP, ORCHARD_CHAPTER as orchard } from '../world/chapters/orchard_valley_scene.ts';
import { createR2ProductionRegions } from '../world/r2_production_regions.ts';
import { bindCreekWorkshopSupply } from '../sim/r2_creek_workshop_supply_host.ts';
import { hasCreekPostWorkVitals,mountFormalCreekPost,hasOriginalFormalCreekPostSchema } from '../sim/r2_creek_formal_post.ts';
import { CREEK_POST_STATIONS,CREEK_POST_STATIONS_VERSION,planFormalCreekPostStations } from '../world/chapters/creek_bay_post_stations.ts';
import { bindCreekFilterMaintenance } from '../sim/r2_creek_filter_maintenance.ts';
import { bindCreekBeaverShore,D3_BEAVER_SHORE } from '../sim/r2_creek_beaver_shore.ts';
import { isCreekD1BenchStand,isCreekD1ControlStand } from '../sim/r2_creek_repair_works.ts';
import { bindFormalCreekRepairRoom,type CreekLiveWater } from '../sim/r2_creek_repair_room.ts';
import { CREEK_SUPPLY_VERSION, planCreekSupplySites } from '../world/chapters/creek_bay_supply_sites.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION as MAP, buildCreekBayHydraulicTerrain, creekBayDownstreamInRange, readCreekBayHydraulicGauges } from '../world/chapters/creek_bay_hydraulics.ts';
import { CREEK_BAY_GRAYBOX } from '../world/chapters/creek_bay_graybox.ts';
import { DAWN_TOWN_VERSION } from '../world/chapters/dawn_town_scene.ts';
import { R2_REGION_CONTENT_REVISION,R2_REGION_NAMESPACE } from '../world/r2_region_content_registry.ts';
import { assembleFormalDawnAndCreekOpening,type DawnOpeningRoomOptions } from './r2_dawn_opening_room.ts';
import type { FormalCreekHost, CreekD2RecoveryPin, CreekMinimumWitnessPin, CreekNativeStoryBodyOperation,
  CreekEarlyChapterPin, CreekFirstWaterJournalRetryPin, CreekNativeSwitchAccess, CreekOriginalCourierReclaimPin } from '../quests/r2_creek_bay_chapter.ts';
import type { CreekMaintenanceVisitAuthority,CreekNativeMaintenanceKind,CreekNativeMaintenanceFact } from '../quests/r2_creek_native_maintenance_visit.ts';
import { installNativeCreekPairedOrder,type NativeCreekPairSource } from '../quests/r2_creek_native_paired_order.ts';
import { bindOrchardPersonalFirstChapter, ORCHARD_CHAPTER_FEET, ORCHARD_PERSONAL_FIRST_CHAPTER, ownsOrchardChapterRead,
  type OrchardChapterRoot, type OrchardChapterScope, type OrchardChapterJ, type OrchardChapterMills } from '../quests/r2_orchard_first_chapter.ts';
import { claimFreshOrchardChapterAllocation, claimFreshOrchardPersonalLocalKAllocation, isFreshOrchardPersonalLocalKSource,
  type FreshOrchardChapterAllocation, type FreshOrchardPersonalLocalKAllocation } from './r2_orchard_chapter_allocation.ts';
import { bindCreekWindpassFirstLoop,CREEK_WINDPASS_FIRST_LOOP,WINDPASS_FIRST_VISIT_MAP,
  dawnCreekTransactionState,type FormalDawnCreekDomain,type TrustedDawnCreekSeat } from './r2_dawn_creek_formal_host.ts';

const dawn='dawn-town',creek='creek-bay',windpass=WINDPASS_CHAPTER,kiln='night-kiln';
/** Read-only authentic original U pin observer. Only the selected Runtime's
 * lexical command captures and retires these objects. No external registrar. */
const actualOriginalSelectedCourierWaterPins=new WeakMap<object,Readonly<{
  raw:SqlConnection;world:object;actor:string;session:unknown;waterRoom:object;
  action:'post-receive'|'post-open-sluice';requestId:string|null;current:()=>boolean;
}>>();
export function isActualOriginalSelectedCourierWaterPin(pin:object,raw:SqlConnection,world:object,actor:string,session:unknown,waterRoom:object,requestId?:string):boolean{
  try{
    const known=actualOriginalSelectedCourierWaterPins.get(pin);
    return !!known&&known.raw===raw&&known.world===world&&known.actor===actor&&known.session===session&&known.waterRoom===waterRoom&&
      (requestId===undefined||(known.action==='post-open-sluice'&&known.requestId===requestId))&&known.current();
  }catch{return false;}
}
/** The native selected chapter's pure identity and deliberate invocation,
 * and the one original post's actual bound lower call, are separate
 * capabilities. These observers never register or synthesize authority. */
const actualOriginalD2SelectionPins=new WeakMap<object,Readonly<{raw:SqlConnection;session:unknown;actor:string;
  current:(inside:boolean)=>boolean}>>();
const actualOriginalD2Invocations=new WeakMap<SqlConnection,Readonly<{session:unknown;actor:string;
  action:OriginalCreekD2Action;kind:'act'|'settle';ref:string;current:(inside:boolean)=>boolean}>>();
type OriginalD2PostVerb='pickup'|'stamp'|'receive'|'return';
const actualOriginalD2PostInvocations=new WeakMap<object,Readonly<{raw:SqlConnection;world:object;session:unknown;
  actor:string;op:OriginalD2PostVerb;current:(inside:boolean)=>boolean}>>();
export function verifiesOriginalCreekD2SelectedPin(raw:SqlConnection,session:unknown,actor:string,token:object,inside:boolean):boolean{
  try{
    const pin=actualOriginalD2SelectionPins.get(token);
    return !!pin&&pin.raw===raw&&pin.session===session&&pin.actor===actor&&pin.current(inside);
  }catch{return false;}
}
export function verifiesOriginalCreekD2Invocation(raw:SqlConnection,session:unknown,actor:string,
    action:OriginalCreekD2Action,inside:boolean,requestId?:string):boolean{
  try{
    const pin=actualOriginalD2Invocations.get(raw);
    if(!pin||pin.session!==session||pin.actor!==actor||pin.action!==action)return false;
    if(action==='accept-courier'||action==='witness-minimum'){
      if(pin.kind!=='act'||requestId!==undefined)return false;
    }else if(action==='post-receive'){
      if(requestId!==undefined)return false;
    }else if(action==='post-open-sluice'){
      if(requestId!=='d2-own:'+pin.ref)return false;
    }else return false;
    return pin.current(inside);
  }catch{return false;}
}
export function isActualOriginalSelectedD2PostInvocation(proof:object,raw:SqlConnection,world:object,session:unknown,actor:string,
    op:OriginalD2PostVerb,inside:boolean):boolean{
  try{
    const pin=actualOriginalD2PostInvocations.get(proof);
    return !!pin&&pin.raw===raw&&pin.world===world&&pin.session===session&&pin.actor===actor&&pin.op===op&&pin.current(inside);
  }catch{return false;}
}
const actualOriginalD2Observations=new WeakMap<SqlConnection,Readonly<{session:unknown;actor:string;
  mark:OriginalWestObservationMark;current:(inside:boolean)=>boolean}>>();
export function verifiesOriginalCreekD2Observation(raw:SqlConnection,session:unknown,actor:string,
    mark:OriginalWestObservationMark,inside:boolean):boolean{
  try{
    const pin=actualOriginalD2Observations.get(raw);
    return !!pin&&pin.session===session&&pin.actor===actor&&pin.mark===mark&&pin.current(inside);
  }catch{return false;}
}
const actualOriginalD2PostAuthorities=new WeakMap<object,Readonly<{raw:SqlConnection;world:object;current:(inside:boolean)=>boolean}>>();
export function isActualOriginalSelectedD2PostAuthority(proof:object,raw:SqlConnection,world:object,inside:boolean):boolean{
  try{
    const pin=actualOriginalD2PostAuthorities.get(proof);
    return !!pin&&pin.raw===raw&&pin.world===world&&pin.current(inside);
  }catch{return false;}
}
const actualOriginalD2WaterAuthorities=new WeakMap<object,Readonly<{raw:SqlConnection;world:object;waterRoom:object;
  file:FormalOriginalFileProof;current:(inside:boolean)=>boolean}>>();
export function isActualOriginalSelectedD2WaterAuthority(proof:object,raw:SqlConnection,world:object,waterRoom:object,
    file:FormalOriginalFileProof,inside:boolean):boolean{
  try{
    const pin=actualOriginalD2WaterAuthorities.get(proof);
    return !!pin&&pin.raw===raw&&pin.world===world&&pin.waterRoom===waterRoom&&pin.file===file&&pin.current(inside);
  }catch{return false;}
}
type Party<S>=Pick<FormalCreekHost<S>,'partyFor'|'partyCompletion'>;
const version={ [dawn]:DAWN_TOWN_VERSION,[creek]:MAP,[orchard]:ORCHARD_MAP,
  // FormalHost also reads the new native D2 observer through Chapter.
  // Preserve the original map literal without reading that cyclic export
  // before the original module has finished evaluating.
  get [windpass]():typeof WINDPASS_FIRST_VISIT_MAP {return WINDPASS_FIRST_VISIT_MAP;},
  [kiln]:KILN_SOUTH_LANDING_MAP } as const;
const key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,90}$/.test(v);
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
function sameBytes(a:Uint8Array,b:Uint8Array){
  return a.length===b.length&&a.every((x,i)=>x===b[i]);
}
function same(a:FormalDawnCreekDomain|FormalOriginalFileProof['choice'],b:FormalDawnCreekDomain){
  return a.worldNamespace===b.worldNamespace&&a.contentRevision===b.contentRevision&&a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;
}
export type OrchardPersonalChapterSelection=Readonly<{
  revision:typeof ORCHARD_PERSONAL_FIRST_CHAPTER;allocation:FreshOrchardChapterAllocation;
}>;
export interface R2LowlandsAuthority<S,J> extends Party<S> {
  opened():Readonly<{db:DawnOpeningRoomOptions['db'];domain:FormalDawnCreekDomain;dawnRoomId:string;creekRoomId:string;
    orchard?:Readonly<{roomId:string;mapVersion:typeof ORCHARD_MAP;fieldRevision?:typeof ORCHARD_FIELDS;millRevision?:typeof ORCHARD_MILL_RACES;residents?:OrchardRoster;shifts?:typeof ORCHARD_DAY_SHIFTS;
      grainReservation?:typeof ORCHARD_FIRST_GRAIN_RESERVATION;firstMill?:typeof ORCHARD_NATIVE_FIRST_MILL;
      firstK?:typeof ORCHARD_NATIVE_K;firstKDrySeal?:typeof ORIGINAL_PRIVATE_ORCHARD_K_DRY_SEAL}>}>|null;
  /** Unused separate owner grant, never inferred from existing Orchard, J, M/N, K or W0 approvals. */
  openedOrchardPersonalChapter?():Readonly<{
    db:SqlConnection;domain:FormalDawnCreekDomain;roomId:string;selection:OrchardPersonalChapterSelection;
  }>|null;
  /** Optional separately approved sealed geography, never part of opened()/actor scope. */
  openedSealedWindpass?():Readonly<{db:SqlConnection;domain:FormalDawnCreekDomain;terrain:SealedWindpassTerrainSpec}>|null;
  /** Separate active pilot authority. Never infer it from sealed map, a login or an old gate. */
  openedCreekWindpassFirstLoop?():Readonly<{db:SqlConnection;domain:FormalDawnCreekDomain;pilot:CreekWindpassFirstLoopSpec}>|null;
  mayDepartToWindpass?(session:S,seat:TrustedDawnCreekSeat):boolean;
  /** Independently granted on the actual native user, not inferred from K. */
  maySealOriginalOrchardK?(session:S,seat:TrustedDawnCreekSeat):boolean;
  /** A W0 pilot is not permission for this site's movement or marker. */
  openedWindpassBambooWalk?():Readonly<{db:SqlConnection;domain:FormalDawnCreekDomain;roomId:string;
    mapVersion:typeof WINDPASS_FIRST_VISIT_MAP;allocation:FreshR2TerrainAllocation;revision:typeof WINDPASS_BAMBOO_WALK}>|null;
  mayWalkWindpassBamboo?(session:S,seat:TrustedDawnCreekSeat):boolean;
  admissionOf(j:J):Readonly<FormalDawnCreekDomain & {actorId:string}>|null;
  seatOf(s:S):TrustedDawnCreekSeat|null;
  /** Read a still-authorized live session for this actor, not persisted identity alone. */
  currentSessionOf(actor:string):S|null;
  /** Render invalidation only. Pure local check. Cannot grant a new reading. */
  displayBound?(session:S):boolean;
  /** Optional private lifecycle port. Missing presence is never revocation. */
  detachedVisit?(actor:string,region:Area,visit:number):'grace'|'revoked'|'unknown';
  /** Exact server-owned connection close recorded while this trusted join is pinned. */
  originalAdmissionTransportClosed?(j:J,actor:string):boolean;
  /** Selected formal first Dawn only: the exact accepted C has entered
   * native destruction, but its real close callback has not occurred.
   * This can retain a known committed arrival, never release that C. */
  originalAdmissionAwaitingPhysicalClose?(j:J,actor:string):boolean;
  hasOwnCharacter(actor:string):boolean;
  mayOperatePublicWater(actor:string):boolean;
  /** Optional narrower approved courier duty. Cannot authorize other gates. */
  mayOperateCourierSluice?(actor:string):boolean;
  /** Server-only, synchronous, serialized with the current visit and team
   * outbox. Only attest revocation if no unjournaled work for this original
   * exists. A timeout, incomplete party history or missing provider is unknown. */
  courierRecoveryStatus?(session:S,seat:TrustedDawnCreekSeat,consignmentSeq:number):
    'revoked-no-pending-work'|'authorized'|'work-pending'|'unknown';
  hasActiveAxeLoan(actor:string):boolean;
  /** Authorize Dawn boards and paid axes independently. Missing = both closed. */
  mayCraftDawn?(session:S,actor:string,visit:number,product:151|201):boolean;
  /** Explicit normal-world feature approval. No production station by default. */
  mayInstallFormalPost?():boolean;
}

export const ORCHARD_PERSONAL_LOCAL_K='orchard-valley-personal-local-k@1';
export type OrchardPersonalLocalKSelection=Readonly<{
  revision:typeof ORCHARD_PERSONAL_LOCAL_K;allocation:FreshOrchardPersonalLocalKAllocation;
}>;
export interface OrchardPersonalLocalKAuthority<S,J> extends R2LowlandsAuthority<S,J> {
  /** This file and three original rooms alone. Names/old edition grants are not this selection. */
  openedOrchardPersonalLocalK():Readonly<{
    db:SqlConnection;domain:FormalDawnCreekDomain;ownerId:string;dawnRoomId:string;creekRoomId:string;
    orchardRoomId:string;mapVersion:typeof ORCHARD_MAP;selection:OrchardPersonalLocalKSelection;
  }>|null;
  maySealOriginalOrchardK(session:S,seat:TrustedDawnCreekSeat):boolean;
}
type OpenOrchardPersonalLocalK<S,J>=Readonly<{
  authority:OrchardPersonalLocalKAuthority<S,J>;selection:OrchardPersonalLocalKSelection;
}>;

type LowlandsOptions=DawnOpeningRoomOptions&{
    readonly creekRoomId:string;
    readonly orchardShifts?:typeof ORCHARD_DAY_SHIFTS;
    readonly orchardGrainReservation?:typeof ORCHARD_FIRST_GRAIN_RESERVATION;
    readonly orchardFirstMill?:typeof ORCHARD_NATIVE_FIRST_MILL;
    readonly orchardFirstK?:typeof ORCHARD_NATIVE_K;
    /** Separate commissioned local packing; not a K, boat or chapter grant. */
    readonly orchardFirstKDrySeal?:typeof ORIGINAL_PRIVATE_ORCHARD_K_DRY_SEAL;
    readonly orchardPersonalChapter?:OrchardPersonalChapterSelection;
    readonly orchardResidents?:OrchardRoster;
    readonly orchardMills?:typeof ORCHARD_MILL_RACES;
    readonly orchardFields?:typeof ORCHARD_FIELDS;
    readonly sealedWindpassTerrain?:SealedWindpassTerrainSpec;
    readonly creekWindpassFirstLoop?:CreekWindpassFirstLoopSpec;
    readonly windpassBambooWalk?:typeof WINDPASS_BAMBOO_WALK;
    /** Trusted boot only, after verifying this journal and excluding older writers. */
    readonly recoverCreekRouteIndex?:true;
  };
export const CREEK_AUTHOR_PAIRED_ORDER='creek-native-maintenance-pair-author@1';
export type CreekAuthorPairedOrderSelection=Readonly<{
  revision:typeof CREEK_AUTHOR_PAIRED_ORDER; allocation:FreshR2CreekPairAllocation;
}>;
type CreekAuthorPairPhase='idle'|'active';
type CreekAuthorPairOpen=Readonly<{
  current(state:CreekAuthorPairPhase):boolean;
  pristine(state:CreekAuthorPairPhase):boolean;
}>;
type CreekAuthorPairAuthority<S,J>=R2LowlandsAuthority<S,J>&{
  openedAuthorCreekPair():Readonly<{
    db:SqlConnection;domain:FormalDawnCreekDomain;dawnRoomId:string;creekRoomId:string;
    selection:CreekAuthorPairedOrderSelection;
  }>|null;
};
export type CreekKilnSouthSelection=Readonly<{
  revision:typeof CREEK_KILN_SOUTH_FIRST_LOOP;mapVersion:typeof KILN_SOUTH_LANDING_MAP;
  roomId:string;allocation:FreshCreekKilnSouthAllocation;
}>;
type SouthPhase='idle'|'active';
type CreekKilnSouthOpen<S>=Readonly<{
  selection:CreekKilnSouthSelection;current(state:SouthPhase):boolean;pristine(state:SouthPhase):boolean;
  depart(session:S,seat:TrustedDawnCreekSeat):boolean;
}>;
export type CreekKilnSouthAuthority<S,J>=R2LowlandsAuthority<S,J>&{
  openedCreekKilnSouth():Readonly<{db:SqlConnection;domain:FormalDawnCreekDomain;ownerId:string;
    dawnRoomId:string;creekRoomId:string;selection:CreekKilnSouthSelection}>|null;
  mayDepartToKilnSouth(session:S,seat:TrustedDawnCreekSeat):boolean;
};
type DawnResidentEditionSelection=Readonly<{
  edition:typeof DAWN_NATIVE_RESIDENTS_EDITION; allocation:FreshR2DawnResidentAllocation; roster:DawnNativeRoster;
}>;
type DawnResidentPrivateAuthority<S,J>=R2LowlandsAuthority<S,J>&{
  openedDawnResidents():Readonly<{db:SqlConnection;domain:FormalDawnCreekDomain;dawnRoomId:string;creekRoomId:string;
    selection:DawnResidentEditionSelection}>|null;
};
type DawnResidentRoot=Readonly<{
  roster:DawnNativeRoster;
  current(phase:'idle'|'active'):boolean;
  pristine(phase:'idle'|'active'):boolean;
}>;

export function assembleR2LowlandsRuntime<S,J>(options:LowlandsOptions,authority:R2LowlandsAuthority<S,J>){
  return assembleR2LowlandsRuntimeCore(options,authority,null,null);
}
type OrchardPersonalLocalKOptions=Omit<LowlandsOptions,'orchardFields'|'orchardMills'|'orchardResidents'|'orchardShifts'|
  'orchardGrainReservation'|'orchardFirstMill'|'orchardFirstK'|'orchardFirstKDrySeal'|'orchardPersonalChapter'|
  'sealedWindpassTerrain'|'creekWindpassFirstLoop'|'windpassBambooWalk'|'recoverCreekRouteIndex'>&{readonly orchardRoomId:string};
/** Explicit fresh server-only selection. No connections/default caller, no old stamp,
 * and no shipping. Actual K actions remain on this assembly's local owner controls. */
export function assembleR2LowlandsOrchardPersonalLocalK<S,J>(options:OrchardPersonalLocalKOptions,
    authority:OrchardPersonalLocalKAuthority<S,J>,chosen:OrchardPersonalLocalKSelection){
  const ordinary:LowlandsOptions=options;
  if(!chosen||chosen.revision!==ORCHARD_PERSONAL_LOCAL_K||typeof authority.openedOrchardPersonalLocalK!=='function'||
      typeof authority.maySealOriginalOrchardK!=='function'||!ordinary.orchardRoomId||ordinary.orchardFields!==undefined||
      ordinary.orchardMills!==undefined||ordinary.orchardResidents!==undefined||ordinary.orchardShifts!==undefined||
      ordinary.orchardGrainReservation!==undefined||ordinary.orchardFirstMill!==undefined||ordinary.orchardFirstK!==undefined||
      ordinary.orchardFirstKDrySeal!==undefined||ordinary.orchardPersonalChapter!==undefined||
      ordinary.sealedWindpassTerrain!==undefined||ordinary.creekWindpassFirstLoop!==undefined||
      ordinary.windpassBambooWalk!==undefined||ordinary.recoverCreekRouteIndex!==undefined)
    throw Error('Explicit original Orchard Personal Local K selection required');
  return assembleR2LowlandsRuntimeCore<S,J>({...options,orchardFields:ORCHARD_FIELDS,orchardMills:ORCHARD_MILL_RACES,
    orchardResidents:ORCHARD_FIRST_ROSTER,orchardShifts:ORCHARD_DAY_SHIFTS,orchardGrainReservation:ORCHARD_FIRST_GRAIN_RESERVATION,
    orchardFirstMill:ORCHARD_NATIVE_FIRST_MILL},authority,null,null,null,null,
    Object.freeze({authority,selection:Object.freeze({...chosen})}));
}
/** Original Dawn/C1 plus a separately granted, new file with exactly one
 * closed K0 landing. A north, pair, orchard or old save cannot select it. */
export function assembleR2LowlandsCreekKilnSouth<S,J>(options:LowlandsOptions,authority:CreekKilnSouthAuthority<S,J>,
    chosen:CreekKilnSouthSelection){
  if(!chosen||chosen.revision!==CREEK_KILN_SOUTH_FIRST_LOOP||chosen.mapVersion!==KILN_SOUTH_LANDING_MAP||
      !/^r2:kiln-south-active:[a-zA-Z0-9._-]{1,88}$/.test(chosen.roomId)||
      options.orchardRoomId!==undefined||options.orchardFields!==undefined||options.orchardMills!==undefined||
      options.orchardResidents!==undefined||options.orchardShifts!==undefined||options.orchardGrainReservation!==undefined||
      options.orchardFirstMill!==undefined||options.orchardFirstK!==undefined||options.orchardFirstKDrySeal!==undefined||
      options.orchardPersonalChapter!==undefined||options.sealedWindpassTerrain!==undefined||
      options.creekWindpassFirstLoop!==undefined||options.windpassBambooWalk!==undefined||options.recoverCreekRouteIndex!==undefined||
      typeof authority.openedCreekKilnSouth!=='function'||typeof authority.mayDepartToKilnSouth!=='function')
    throw Error('Explicit fresh Creek–Kiln South selection required');
  options=Object.freeze({...options,domain:Object.freeze({...options.domain})});
  const selection=Object.freeze({...chosen}),{db,domain,roomId,creekRoomId,ownerId}=options;
  const pin=claimFreshCreekKilnSouthAllocation(selection.allocation,db);
  if(!pin||pin.ownerId!==ownerId)throw Error('No original separately allocated Creek–Kiln file');
  const current=(state:SouthPhase)=>{
    try{
      const active=state==='active';
      if(dawnCreekTransactionState(db)!==state||!pin.current(active))return false;
      const g=authority.openedCreekKilnSouth();
      return g?.db===db&&same(g.domain,domain)&&g.ownerId===ownerId&&g.dawnRoomId===roomId&&g.creekRoomId===creekRoomId&&
        g.selection.roomId===selection.roomId&&g.selection.mapVersion===selection.mapVersion&&
        g.selection.revision===selection.revision&&g.selection.allocation===selection.allocation&&pin.current(active);
    }catch{return false;}
  };
  const opened:CreekKilnSouthOpen<S>=Object.freeze({
    selection,current,
    pristine:(state:SouthPhase)=>current(state)&&pin.pristine(state==='active')&&coldSealedWindpassBoot(db,ownerId,state)&&current(state),
    depart:(s:S,seat:TrustedDawnCreekSeat)=>seat.actorId===ownerId&&seat.region===creek&&authority.mayDepartToKilnSouth(s,seat)===true,
  });
  if(!opened.pristine('idle'))throw Error('Original cold Creek–Kiln file refused');
  return assembleR2LowlandsRuntimeCore(options,authority,null,opened);
}
/** Explicit server-only author variant. No Lowlands connector or normal runtime
 * selects it. Its separately granted allocation is never a W0, K or resume. */
export function assembleR2LowlandsAuthorPairedRuntime<S,J>(options:LowlandsOptions,authority:CreekAuthorPairAuthority<S,J>,
    chosen:CreekAuthorPairedOrderSelection){
  if(!chosen||chosen.revision!==CREEK_AUTHOR_PAIRED_ORDER||typeof authority.openedAuthorCreekPair!=='function'||
     options.orchardRoomId!==undefined||options.orchardFields!==undefined||options.orchardMills!==undefined||
     options.orchardResidents!==undefined||options.orchardShifts!==undefined||options.orchardGrainReservation!==undefined||
     options.orchardFirstMill!==undefined||options.orchardFirstK!==undefined||options.orchardFirstKDrySeal!==undefined||
     options.orchardPersonalChapter!==undefined||options.sealedWindpassTerrain!==undefined||
     options.creekWindpassFirstLoop!==undefined||options.windpassBambooWalk!==undefined||options.recoverCreekRouteIndex!==undefined)
    throw Error('Explicit fresh dedicated two-room Creek pair selection required');
  options=Object.freeze({...options,domain:Object.freeze({...options.domain})});
  const selection=Object.freeze({...chosen}),{db,domain,roomId,creekRoomId,ownerId}=options;
  const native=claimFreshR2CreekPairAllocation(selection.allocation,db);
  if(native===null)throw Error('Need the original unclaimed Creek pair native allocation');
  const current=(state:CreekAuthorPairPhase):boolean=>{
    try{
      const active=state==='active';
      if(dawnCreekTransactionState(db)!==state||!native.current(active))return false;
      const a=authority.openedAuthorCreekPair();
      return a?.db===db&&same(a.domain,domain)&&a.dawnRoomId===roomId&&a.creekRoomId===creekRoomId&&
        a.selection.revision===selection.revision&&a.selection.allocation===selection.allocation&&native.current(active);
    }catch{return false;}
  };
  const opened:CreekAuthorPairOpen=Object.freeze({
    current,
    pristine:(state:CreekAuthorPairPhase)=>current(state)&&native.pristine(state==='active')&&
      coldSealedWindpassBoot(db,ownerId,state)&&current(state),
  });
  if(!opened.pristine('idle'))throw Error('Original dedicated Creek pair allocation preflight refused');
  return assembleR2LowlandsRuntimeCore(options,authority,opened,null);
}
/** Explicit private fresh installation only. No existing host invokes it. */
export function assembleR2LowlandsDawnResidents<S,J>(options:LowlandsOptions,authority:DawnResidentPrivateAuthority<S,J>,
    chosen:DawnResidentEditionSelection){
  if(mustHoldOriginalFormalLowlandsOutsideService(options.db))
    throw Error('Original formal owner file cannot select the private Dawn resident edition');
  if(!chosen||chosen.edition!==DAWN_NATIVE_RESIDENTS_EDITION||!isDawnNativeRoster(chosen.roster)||
     typeof authority.openedDawnResidents!=='function'||options.orchardRoomId!==undefined||options.orchardFields!==undefined||
     options.orchardMills!==undefined||options.orchardShifts!==undefined||options.orchardResidents!==undefined||
     options.orchardGrainReservation!==undefined||options.orchardFirstMill!==undefined||options.orchardFirstK!==undefined||
     options.orchardFirstKDrySeal!==undefined||options.orchardPersonalChapter!==undefined||options.sealedWindpassTerrain!==undefined||
     options.creekWindpassFirstLoop!==undefined||options.windpassBambooWalk!==undefined||options.recoverCreekRouteIndex!==undefined)
    throw Error('Need a separately selected fresh Dawn resident file');
  options=Object.freeze({...options,domain:Object.freeze({...options.domain})});
  const {db,domain,roomId,creekRoomId,ownerId}=options;
  const selection=Object.freeze({...chosen}), native=claimFreshR2DawnResidentAllocation(selection.allocation,db);
  if(!native)throw Error('Original unclaimed Dawn resident allocation required');
  const current=(phase:'idle'|'active'):boolean=>{
    try{
      const active=phase==='active';
      if(dawnCreekTransactionState(db)!==phase||!native.current(active))return false;
      const open=authority.openedDawnResidents();
      return open?.db===db&&same(open.domain,domain)&&open.dawnRoomId===roomId&&open.creekRoomId===creekRoomId&&
        open.selection.edition===selection.edition&&open.selection.allocation===selection.allocation&&
        open.selection.roster===selection.roster&&native.current(active);
    }catch{return false;}
  };
  const root:DawnResidentRoot=Object.freeze({roster:selection.roster,current,
    pristine:(phase:'idle'|'active')=>current(phase)&&native.pristine(phase==='active')&&
      coldSealedWindpassBoot(db,ownerId,phase)&&current(phase)});
  if(!root.pristine('idle'))throw Error('Unknown original private Dawn first-roster file');
  return assembleR2LowlandsRuntimeCore(options,authority,null,null,root);
}

/** Internal explicit composition. The caller first proves the middleware
 * is bound to this actual file and consumes its original one-use owner claim. */
export function assembleOriginalFormalExclusiveLowlandsRuntime<S,J>(options:LowlandsOptions,
    authority:R2LowlandsAuthority<S,J>,formal:FormalOriginalFileProof,ingress:OriginalFormalSelectedMiddleware,westFirst=false,westObserve=false,
    d2Edition?:typeof ORIGINAL_CREEK_OWN_D2_POST) {
  if(westObserve===true&&westFirst!==true)throw Error('Original Creek observations require the selected first WEST carrier');
  if(formal.d2Edition!==d2Edition||(d2Edition!==undefined&&(d2Edition!==ORIGINAL_CREEK_OWN_D2_POST||
      westFirst!==true||westObserve!==true||!isOriginalFormalD2NativeRaw(options.db)||
      !isActualOriginalD2ConnectionAuthority(authority,options.db,ingress,formal))))
    throw Error('Original own D2 needs its exact separately selected fresh native file and first WEST observations');
  return assembleR2LowlandsRuntimeCore(options,authority,null,null,null,Object.freeze({owner:formal,ingress,
    westFirst:westFirst===true,westObserve:westObserve===true,...(d2Edition===undefined?{}:{d2Edition})}));
}
function assembleR2LowlandsRuntimeCore<S,J>(options:LowlandsOptions,authority:R2LowlandsAuthority<S,J>,
    authorPair:CreekAuthorPairOpen|null,southOpen:CreekKilnSouthOpen<S>|null,dawnPrivate:DawnResidentRoot|null=null,
    formal:Readonly<{owner:FormalOriginalFileProof;ingress:OriginalFormalSelectedMiddleware;westFirst:boolean;westObserve:boolean;
      d2Edition?:typeof ORIGINAL_CREEK_OWN_D2_POST}>|null=null,
    localK:OpenOrchardPersonalLocalK<S,J>|null=null){
  const selectedD2=formal?.d2Edition===ORIGINAL_CREEK_OWN_D2_POST;
  if(isOriginalFormalD2SelectedRaw(options.db)!==selectedD2||
      selectedD2&&(!formal||formal.owner.d2Edition!==ORIGINAL_CREEK_OWN_D2_POST||
        !formal.westFirst||!formal.westObserve||!isOriginalFormalD2NativeRaw(options.db)||
        !isActualOriginalD2ConnectionAuthority(authority,options.db,formal.ingress,formal.owner)))
    throw Error('The actual selected D2 native raw never belongs to another Lowlands carrier');
  if(isFreshOrchardPersonalLocalKSource(options.db)!==(localK!==null)||
      (localK!==null&&(formal!==null||authorPair!==null||southOpen!==null||dawnPrivate!==null||localK.authority!==authority)))
    throw Error('The fresh Orchard Personal Local K file cannot select any other Lowlands edition');
  // Formal service only starts the original Dawn/Creek pair. Do not pass
  // this root to private terrain, Orchard, author-pair or recovery loaders.
  if(formal&&(formal.owner.ownerId!==options.ownerId||!same(formal.owner.choice,options.domain)||authorPair||southOpen||dawnPrivate||
      options.orchardRoomId!==undefined||options.orchardFields!==undefined||options.orchardMills!==undefined||
      options.orchardResidents!==undefined||options.orchardShifts!==undefined||options.orchardGrainReservation!==undefined||
      options.orchardFirstMill!==undefined||options.orchardFirstK!==undefined||options.orchardFirstKDrySeal!==undefined||
      options.orchardPersonalChapter!==undefined||options.sealedWindpassTerrain!==undefined||
      options.creekWindpassFirstLoop!==undefined||options.windpassBambooWalk!==undefined||
      options.recoverCreekRouteIndex!==undefined))
    throw Error('The exclusive original owner only selects the actual original Dawn and Creek');
  if((dawnPrivate!==null&&(authorPair!==null||southOpen!==null))||
     isPrivateFreshDawnResidentSource(options.db)!==(dawnPrivate!==null))
    throw Error('Private Dawn resident allocation cannot select another Lowlands edition');
  options=Object.freeze({...options,domain:Object.freeze({...options.domain})});
  assertNotK8T1DryAllocationForOldLowlands(options.db);
  let formalHeld=false;
  const originalFilePermitted=()=>{
    if(formal===null)return !mustHoldOriginalFormalLowlandsOutsideService(options.db);
    const phase=dawnCreekTransactionState(options.db);
    if(!formalHeld&&phase!=='unknown'&&
        originalFormalMiddlewareIsCurrent(formal.ingress,options.db,options.domain)&&
        originalFormalClaimIsCurrent(options.db,formal.owner,phase==='active'))return true;
    formalHeld=true;
    return false;
  };
  if(!originalFilePermitted())
    throw Error('Original formal owner file requires a separately installed service');
  const {db,roomId,creekRoomId,ownerId,domain}=options;
  const {orchardRoomId,orchardFields,orchardMills,orchardResidents,orchardShifts,orchardGrainReservation,orchardFirstMill}=options;
  const orchardFirstK=localK===null?options.orchardFirstK:ORCHARD_NATIVE_K;
  const orchardFirstKDrySeal=localK===null?options.orchardFirstKDrySeal:ORIGINAL_PRIVATE_ORCHARD_K_DRY_SEAL;
  const areas:readonly Area[]=orchardRoomId?[dawn,creek,orchard]:[dawn,creek];
  const selected=options.sealedWindpassTerrain;
  if(selected!==undefined&&(!orchardRoomId||options.recoverCreekRouteIndex===true||
      !isSealedWindpassTerrainSpec(selected)))throw Error('Explicit fresh sealed Windpass selection required');
  const fourth=selected===undefined?null:Object.freeze({...selected});
  const firstSelected=options.creekWindpassFirstLoop;
  if(firstSelected!==undefined&&(!firstSelected||fourth||!orchardRoomId||options.recoverCreekRouteIndex===true||
      !isCreekWindpassFirstLoopSpec(firstSelected)||!authority.openedCreekWindpassFirstLoop||!authority.mayDepartToWindpass))
    throw Error('First Windpass visit requires its own explicit new installation');
  const first=firstSelected===undefined?null:Object.freeze({...firstSelected});
  const withBamboo=options.windpassBambooWalk;
  if(withBamboo!==undefined&&(withBamboo!==WINDPASS_BAMBOO_WALK||!first||
      !authority.openedWindpassBambooWalk||!authority.mayWalkWindpassBamboo))
    throw Error('Private Windpass bamboo walk needs separate explicit scope and the active first-visit edition');
  const chosen=fourth??first;
  const chapterSelection=options.orchardPersonalChapter===undefined?null:Object.freeze({...options.orchardPersonalChapter});
  if(chapterSelection!==null&&(!orchardRoomId||chosen!==null||options.recoverCreekRouteIndex!==undefined||
     chapterSelection.revision!==ORCHARD_PERSONAL_FIRST_CHAPTER||!authority.openedOrchardPersonalChapter||
     orchardFields!==ORCHARD_FIELDS||orchardMills!==ORCHARD_MILL_RACES||orchardFirstMill!==ORCHARD_NATIVE_FIRST_MILL||
     orchardGrainReservation!==ORCHARD_FIRST_GRAIN_RESERVATION||orchardFirstK!==undefined||orchardFirstKDrySeal!==undefined))
    throw Error('Need a separately selected fresh Orchard personal chapter only');
  const pin=chosen?claimFreshR2TerrainAllocation(chosen.allocation,db):null;
  const chapterEdition=localK?.selection.revision??chapterSelection?.revision??null;
  const chapterPin=localK!==null?claimFreshOrchardPersonalLocalKAllocation(localK.selection.allocation,db):
    chapterSelection===null?null:claimFreshOrchardChapterAllocation(chapterSelection.allocation,db);
  let chapterEditionReserved=false;
  function openedChapterGrant(phase:'idle'|'active'){
    try{
      if(chapterEdition===null||chapterPin===null||dawnCreekTransactionState(db)!==phase||!chapterPin.current(phase==='active'))return false;
      if(localK!==null){
        const o=localK.authority.openedOrchardPersonalLocalK();
        return o?.db===db&&same(o.domain,domain)&&o.ownerId===ownerId&&o.dawnRoomId===roomId&&o.creekRoomId===creekRoomId&&
          o.orchardRoomId===orchardRoomId&&o.mapVersion===ORCHARD_MAP&&o.selection.revision===localK.selection.revision&&
          o.selection.allocation===localK.selection.allocation&&chapterPin.current(phase==='active');
      }
      if(chapterSelection===null)return false;
      const o=authority.openedOrchardPersonalChapter?.();
      return o?.db===db&&same(o.domain,domain)&&o.roomId===orchardRoomId&&
        o.selection.revision===chapterSelection.revision&&o.selection.allocation===chapterSelection.allocation&&
        chapterPin.current(phase==='active');
    }catch{return false;}
  }
  function originalChapterBoot(phase:'idle'|'active'){
    return chapterPin?.ownerId===ownerId&&openedChapterGrant(phase)&&
      chapterPin.pristine(phase==='active')&&dawnCreekTransactionState(db)===phase;
  }
  function openedFirst(){
    if(!first||!pin)return false;
    try{
      if(!pin())return false;
      const o=authority.openedCreekWindpassFirstLoop?.();
      return o?.db===db&&same(o.domain,domain)&&o.pilot.roomId===first.roomId&&o.pilot.mapVersion===first.mapVersion&&
        o.pilot.revision===first.revision&&o.pilot.allocation===first.allocation;
    }catch{return false;}
  }
  function openedBamboo(){
    if(withBamboo!==WINDPASS_BAMBOO_WALK||!first||!openedFirst())return false;
    try{
      const o=authority.openedWindpassBambooWalk?.();
      return o?.db===db&&same(o.domain,domain)&&o.roomId===first.roomId&&o.mapVersion===first.mapVersion&&
        o.allocation===first.allocation&&o.revision===withBamboo;
    }catch{return false;}
  }
  function openedFourth(){
    if(!fourth||!pin?.())return false;
    try{
      const o=authority.openedSealedWindpass?.();
      return o?.db===db&&same(o.domain,domain)&&o.terrain.roomId===fourth.roomId&&
        o.terrain.mapVersion===fourth.mapVersion&&o.terrain.allocation===fourth.allocation;
    }catch{return false;}
  }
  if(fourth&&(!openedFourth()||!coldSealedWindpassBoot(db,ownerId,'idle')))
    throw Error('Sealed Windpass requires an approved fresh dedicated database');
  if(first&&(!openedFirst()||!coldSealedWindpassBoot(db,ownerId,'idle')))
    throw Error('Private first Windpass loop requires separate new-file approval');
  if(chapterEdition!==null&&!originalChapterBoot('idle'))
    throw Error('No verified original fresh Orchard chapter file');
  // An unverified/ambient SQL transaction is not an authoritative boundary
  // for either publishing hydraulics or returning durable route receipts.
  if(dawnCreekTransactionState(db)!=='idle')throw Error('R2 Lowlands requires SQLite outer-transaction status');
  let retired=false,arrivalUnconfirmed=false,benchPaused=false,wheatPaused=false;
  let bound:ReturnType<typeof assembleFormalDawnAndCreekOpening<S,J>>|null=null;
  let dawnResidents:ReturnType<typeof mountDawnNativeResidents>|null=null, dawnResidentsSaved=false, ownDawnMarker=false;
  const dawnMarkerSql='CREATE TABLE '+R2_PRIVATE_REGIONAL_WORKSHOP_MARKER+
    ' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT';
  function dawnMarkerCurrent(){
    try {
      const expected=R2_PRIVATE_REGIONAL_WORKSHOP_MARKER;
      const objects=db.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema '+
        'WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',[expected,expected]);
      const t=objects[0];
      const rows=objects.length===1&&t?.type==='table'&&t.name===expected&&t.tbl_name===expected&&
        t.sql===dawnMarkerSql&&typeof t.rootpage==='number'&&t.rootpage>0?
        db.all('SELECT singleton,map_version FROM main.'+expected+' LIMIT 2',[]):[];
      return rows.length===1&&rows[0]?.singleton===1&&rows[0].map_version===DAWN_NATIVE_RESIDENTS_EDITION;
    }catch{return false;}
  }
  let pairedOrder:ReturnType<typeof installNativeCreekPairedOrder<S>>|null=null;
  let authorPairReserved=false,southReserved=false;
  function knownSouthColdFormat(){
    try{
      if(!southOpen||!exactOriginalCreekWitnessTable(db,privateRegional,regionalSql,true,false))return false;
      const rows=db.all('SELECT singleton,map_version FROM main.'+privateRegional+' LIMIT 2',[]);
      return rows.length===1&&rows[0]?.singleton===1&&rows[0].map_version===southOpen.selection.mapVersion;
    }catch{return false;}
  }
  function knownAuthorPairColdFormat(){
    try {
      const names=[privateRegional,privateRegional];
      const schema=db.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',names);
      const table=schema[0];
      if(schema.length!==1||table?.type!=='table'||table.name!==privateRegional||
         table.tbl_name!==privateRegional||table.sql!==regionalSql)return false;
      const tags=db.all('SELECT singleton,map_version FROM main.'+privateRegional+' LIMIT 2',[]);
      return tags.length===1&&tags[0]?.singleton===1&&tags[0].map_version===CREEK_AUTHOR_PAIRED_ORDER;
    }catch{return false;}
  }
  let millWaterHeld=false,millWorkHeld=false,kCustodyHeld=false,kDrySealHeld=false;
  let kDrySealInvoking=false;
  function runKDrySeal<T>(work:()=>T,denied:()=>T):T {
    if(kDrySealInvoking)return denied();
    kDrySealInvoking=true;
    try{return work();}finally{kDrySealInvoking=false;}
  }
  let windLoop:ReturnType<typeof bindCreekWindpassFirstLoop<S>>|null=null, ownWindpassChapterProof=false;
  let activeWind:ReturnType<typeof installWindpassFirstNativeRoom>|null=null;
  let southLoop:ReturnType<typeof bindCreekKilnSouthFirstLoop<S>>|null=null,ownSouthChapterProof=false;
  let activeSouth:ReturnType<typeof installPrivateCreekKilnSouthNativeRoom>|null=null;
  let bambooWalk:ReturnType<typeof bindWindpassBambooWalk<S>>|null=null;
  const liveWindKnown=()=>bambooWalk?!bambooWalk.held()&&activeWind?.nativeKnown()===true:activeWind?.nativeReady()===true;
  function canWrite(){return !formalHeld&&!millWaterHeld&&!millWorkHeld&&!kCustodyHeld&&!kDrySealHeld&&!wheatPaused&&!benchPaused&&
    !dawnResidents?.held()&&
    (!bound||bound.bridge.unconfirmedCrossing()===null)&&
    (!windLoop?.held()||windLoop.nativeWriteWindow())&&
    (!southLoop?.held()||southLoop.nativeWriteWindow());}
  function validSave() {return canWrite()&&openedSave();}
  function openedSave() {
    if(retired||millWaterHeld||(formal!==null&&!originalFilePermitted()))return false;
    if(dawnPrivate){
      const phase=dawnCreekTransactionState(db);
      if(phase==='unknown'||!dawnPrivate.current(phase)||(ownDawnMarker&&!dawnMarkerCurrent()))return false;
    }
    if(southOpen!==null){
      const phase=dawnCreekTransactionState(db);
      if(phase==='unknown'||!southOpen.current(phase)||(southReserved&&!knownSouthColdFormat()))return false;
    }
    if(authorPair!==null){
      const current=dawnCreekTransactionState(db);
      if(current==='unknown'||!authorPair.current(current)||(authorPairReserved&&!knownAuthorPairColdFormat()))return false;
    }
    if(chapterEdition!==null){
      const phase=dawnCreekTransactionState(db);
      if(phase==='unknown'||!openedChapterGrant(phase)||(chapterEditionReserved&&!ownsChapterEdition()))return false;
    }
    let o:ReturnType<typeof authority.opened>;
    try {o=authority.opened();} catch {o=null;}
    if(o?.db!==db||o.dawnRoomId!==roomId||o.creekRoomId!==creekRoomId||!same(o.domain,domain)||
       (orchardRoomId!==undefined&&(o.orchard?.roomId!==orchardRoomId||o.orchard.mapVersion!==ORCHARD_MAP||
         o.orchard.fieldRevision!==orchardFields||o.orchard.millRevision!==orchardMills||
         o.orchard.residents!==orchardResidents||o.orchard.shifts!==orchardShifts||
         o.orchard.grainReservation!==orchardGrainReservation||o.orchard.firstMill!==orchardFirstMill||
         o.orchard.firstK!==options.orchardFirstK||o.orchard.firstKDrySeal!==options.orchardFirstKDrySeal))){
      retired=true;return false;
    }
    return formal===null||originalFilePermitted();
  }
  if(domain.worldNamespace!==R2_REGION_NAMESPACE||domain.contentRevision!==R2_REGION_CONTENT_REVISION||
     !key(domain.worldSaveId)||!key(domain.saveEpoch)||!/^r2:creek:[a-zA-Z0-9._-]{1,88}$/.test(creekRoomId)||!validSave())
    throw Error('Must use the approved opened R2 Lowlands save');
  if(typeof roomId!=='string'||!/^r2:dawn:[a-zA-Z0-9._-]{1,88}$/.test(roomId)||
     typeof creekRoomId!=='string'||typeof ownerId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(ownerId)||
     (orchardRoomId!==undefined&&(typeof orchardRoomId!=='string'||!/^r2:orchard:[a-zA-Z0-9._-]{1,88}$/.test(orchardRoomId)))||
     (orchardFirstK!==undefined&&(orchardFirstK!==ORCHARD_NATIVE_K||orchardFirstMill!==ORCHARD_NATIVE_FIRST_MILL))||
     (orchardFirstKDrySeal!==undefined&&(orchardFirstKDrySeal!==ORIGINAL_PRIVATE_ORCHARD_K_DRY_SEAL||orchardFirstK!==ORCHARD_NATIVE_K||
       typeof authority.maySealOriginalOrchardK!=='function'||db.nativeTransactionStatusSupported!==true||
       db.get('PRAGMA main.locking_mode',[])?.locking_mode!=='exclusive'||
       !db.all('PRAGMA database_list',[]).some(r=>r.name==='main'&&typeof r.file==='string'&&r.file.length>0)))||
     (orchardFirstMill!==undefined&&(orchardFirstMill!==ORCHARD_NATIVE_FIRST_MILL||orchardMills!==ORCHARD_MILL_RACES||
       orchardGrainReservation!==ORCHARD_FIRST_GRAIN_RESERVATION))||
     (orchardGrainReservation!==undefined&&(orchardGrainReservation!==ORCHARD_FIRST_GRAIN_RESERVATION||
       orchardShifts!==ORCHARD_DAY_SHIFTS))||
     (orchardShifts!==undefined&&(orchardShifts!==ORCHARD_DAY_SHIFTS||orchardResidents!==ORCHARD_FIRST_ROSTER))||
     (orchardResidents!==undefined&&(!orchardFields||!isOrchardRoster(orchardResidents)))||
     (orchardMills!==undefined&&(!orchardFields||orchardMills!==ORCHARD_MILL_RACES))||
     (orchardFields!==undefined&&(!orchardRoomId||orchardFields!==ORCHARD_FIELDS))||
     !Number.isSafeInteger(options.clock.nowMs()))
    throw Error('Invalid Lowlands room, clock or owner');
  // An actor lease cannot exclude an empty second host. Both modes must win
  // this file-wide reservation BEFORE any installer writes a room. The native
  // installers require a root-idle connection, so reserve in a short separate
  // transaction. A failed installation remains quarantined, never taken over.
  const installation=randomUUID();
  const rooms=[roomId,creekRoomId,orchardRoomId??null];
  const marker='r2_lowlands_installation_v1';
  // Exact shared cold-format fence: keep the other regional modes separate.
  // This name is consumed by the ordinary native raw and injected fences.
  const privateRegional=R2_PRIVATE_REGIONAL_WORKSHOP_MARKER;
  const ownEdition='r2_orchard_personal_chapter_edition_v1';
  const regionalSql='CREATE TABLE '+privateRegional+
    ' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT';
  const editionSql='CREATE TABLE '+ownEdition+
    ' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), installation TEXT NOT NULL, edition TEXT NOT NULL,'+
    ' owner TEXT NOT NULL, room TEXT NOT NULL, map TEXT NOT NULL) STRICT';
  function ownsChapterEdition(){
    try{
      if(chapterEdition===null)return false;
      const names=[privateRegional,ownEdition];
      const rows=db.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)',
        [...names,...names]);
      if(rows.length!==2||![[privateRegional,regionalSql],[ownEdition,editionSql]].every(([name,sql])=>
        rows.some(r=>r.type==='table'&&r.name===name&&r.tbl_name===name&&r.sql===sql)))return false;
      const tags=db.all('SELECT * FROM main.'+privateRegional+' LIMIT 2',[]);
      const entries=db.all('SELECT * FROM main.'+ownEdition+' LIMIT 2',[]);
      const r=entries[0];
      return tags.length===1&&tags[0]?.singleton===1&&tags[0].map_version===chapterEdition&&entries.length===1&&
        r?.singleton===1&&r.installation===installation&&r.edition===chapterEdition&&
        r.owner===ownerId&&r.room===orchardRoomId&&r.map===ORCHARD_MAP;
    }catch{return false;}
  }
  const markerDdl=`CREATE TABLE ${marker}(
      slot INTEGER PRIMARY KEY CHECK(slot=1),installation TEXT NOT NULL,phase TEXT NOT NULL,
      owner TEXT NOT NULL,world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,content_rev TEXT NOT NULL,
      dawn TEXT NOT NULL,creek TEXT NOT NULL,orchard TEXT
    ) STRICT`;
  function exactCreekWitnessInstallation() {
    if(!exactOriginalCreekWitnessTable(db,marker,markerDdl,true,false))return false;
    const rows=db.all('SELECT * FROM main.'+marker+' LIMIT 2',[]), row=rows[0];
    return rows.length===1&&row?.slot===1&&row?.installation===installation&&row.phase==='ready'&&row.owner===ownerId&&
      row.world_save===domain.worldSaveId&&row.save_epoch===domain.saveEpoch&&row.content_rev===domain.contentRevision&&
      row.dawn===roomId&&row.creek===creekRoomId&&row.orchard===(orchardRoomId??null);
  }
  function ownsInstallation(phase:'installing'|'ready'){
    const row=db.get(`SELECT * FROM ${marker} WHERE slot=1`,[]);
    return row?.installation===installation&&row.phase===phase&&row.owner===ownerId&&
      row.world_save===domain.worldSaveId&&row.save_epoch===domain.saveEpoch&&row.content_rev===domain.contentRevision&&
      row.dawn===roomId&&row.creek===creekRoomId&&row.orchard===(orchardRoomId??null);
  }
  let protectFreshWorlds=false;
  function noOriginalWorldAssets(){
    try{
      for(const table of ['room_chunks','room_chunk_roofs','room_world_state'] as const){
        const entry=db.get('SELECT name,type FROM main.sqlite_schema WHERE name COLLATE NOCASE=?',[table]);
        if(entry===undefined){
          if(table==='room_chunks')return false; // Baseline table, not a lazy asset sidecar.
          continue;
        }
        if(entry.name!==table||entry.type!=='table'||
           db.get(`SELECT 1 FROM main.${table} WHERE room_id IN (?,?,?) LIMIT 1`,rooms)!==undefined)return false;
      }
      return true;
    }catch{return false;}
  }
  if(dawnCreekTransactionState(db)!=='idle')throw Error('Cannot reserve inside a transaction');
  db.transaction(()=>{
    // The isolated option's last read-only preflight is still before the first schema statement.
    if(fourth&&(!openedFourth()||!coldSealedWindpassBoot(db,ownerId,'active')))
      throw Error('Fresh sealed Windpass preflight changed');
    if(first&&(!openedFirst()||!coldSealedWindpassBoot(db,ownerId,'active')))
      throw Error('Fresh private Windpass preflight changed');
    if(southOpen!==null&&!southOpen.pristine('active'))
      throw Error('Original separately selected Creek–Kiln root changed before reservation');
    if(dawnPrivate&&!dawnPrivate.pristine('active'))throw Error('The fresh private Dawn owner or native root changed');
    if(authorPair!==null&&!authorPair.pristine('active'))
      throw Error('Original dedicated Creek pair root changed before reservation');
    if(chapterEdition!==null&&!originalChapterBoot('active'))
      throw Error('Original Orchard chapter file changed before reservation');
    if(dawnCreekTransactionState(db)!=='active'||db.get('SELECT id FROM users WHERE id=?',[ownerId])?.id!==ownerId)
      throw Error('Missing Lowlands owner');
    if(!originalFilePermitted())
      throw Error('Original formal owner format cannot use this Lowlands reservation');
    // Deliberately no IF NOT EXISTS. A pending, completed or damaged marker
    // must reject re-entry before even one existing room can be touched.
    assertNotK8T1DryAllocationForOldLowlands(db);
    db.exec(markerDdl);
    if(db.get("SELECT 1 FROM sqlite_schema WHERE name='r2_lowlands_orchard_entry_v1'",[])||
       (orchardRoomId!==undefined&&(db.get("SELECT 1 FROM sqlite_schema WHERE name='r2_dawn_creek_active_visit'",[])||
         db.get('SELECT 1 FROM rooms WHERE id IN (?,?,?) LIMIT 1',rooms))))
      throw Error('Cannot repurpose an existing save for Orchard');
    if(db.run(`INSERT INTO ${marker} VALUES(1,?,'installing',?,?,?,?,?,?,?)`,
       [installation,ownerId,domain.worldSaveId,domain.saveEpoch,domain.contentRevision,...rooms]).changes!==1||
       !ownsInstallation('installing')||dawnCreekTransactionState(db)!=='active')throw Error('Lowlands reservation failed');
    if(chapterEdition!==null){
      // All three names commit together before any player/room/asset row.
      db.exec(regionalSql.replace('CREATE TABLE ','CREATE TABLE main.')+';'+editionSql.replace('CREATE TABLE ','CREATE TABLE main.'));
      if(db.run('INSERT INTO main.'+privateRegional+' VALUES(1,?)',[chapterEdition]).changes!==1||
         db.run('INSERT INTO main.'+ownEdition+' VALUES(1,?,?,?,?,?)',
           [installation,chapterEdition,ownerId,orchardRoomId,ORCHARD_MAP]).changes!==1||
         !openedChapterGrant('active')||!ownsChapterEdition())
        throw Error('Private Orchard chapter edition marker is not confirmed');
    }
    // Take one advisory read under the existing writer lock, after the
    // original reservation writes. A mixed or unreadable group keeps its
    // existing load path (including two-room journal recovery), unprotected.
    protectFreshWorlds=noOriginalWorldAssets();
    if(authorPair!==null&&(!protectFreshWorlds||!authorPair.current('active')))
      throw Error('Original dedicated Creek pair reservation is unconfirmed');
    if(authorPair!==null){
      db.exec(regionalSql.replace('CREATE TABLE ','CREATE TABLE main.'));
      if(db.run('INSERT INTO main.'+privateRegional+' VALUES(1,?)',
         [CREEK_AUTHOR_PAIRED_ORDER]).changes!==1||!knownAuthorPairColdFormat()||dawnCreekTransactionState(db)!=='active')
        throw Error('Original Creek pair private cold marker not reserved');
    }
    if(southOpen!==null){
      if(!protectFreshWorlds||!southOpen.current('active'))throw Error('Creek–Kiln needs an exclusive fresh frame-zero file');
      db.exec(regionalSql.replace('CREATE TABLE ','CREATE TABLE main.'));
      if(db.run('INSERT INTO main.'+privateRegional+' VALUES(1,?)',[southOpen.selection.mapVersion]).changes!==1||
          !knownSouthColdFormat()||!southOpen.current('active')||dawnCreekTransactionState(db)!=='active')
        throw Error('Native Creek–Kiln cold marker was not reserved');
    }
    if(dawnPrivate){
      if(!protectFreshWorlds||!dawnPrivate.current('active'))throw Error('Missing fresh private Dawn room authority');
      db.exec(dawnMarkerSql.replace('CREATE TABLE ','CREATE TABLE main.'));
      if(db.run('INSERT INTO main.'+R2_PRIVATE_REGIONAL_WORKSHOP_MARKER+' (singleton,map_version) VALUES(1,?)',
          [DAWN_NATIVE_RESIDENTS_EDITION]).changes!==1||!dawnMarkerCurrent()||!dawnPrivate.current('active'))
        throw Error('Unknown private Dawn cold installation marker');
      ownDawnMarker=true;
    }
    if((orchardResidents||orchardMills)&&!protectFreshWorlds)throw Error('Orchard services require fresh world assets');
    if(!originalFilePermitted())
      throw Error('Original formal owner format changed before Lowlands reservation commit');
    assertNotK8T1DryAllocationForOldLowlands(db);
  });
  if(dawnCreekTransactionState(db)!=='idle'||!ownsInstallation('installing')||!validSave()||
      !originalFilePermitted())
    throw Error('Unconfirmed Lowlands installation');
  assertNotK8T1DryAllocationForOldLowlands(db);
  if(authorPair!==null){
    if(!authorPair.current('idle')||!knownAuthorPairColdFormat()||dawnCreekTransactionState(db)!=='idle')
      throw Error('Private Creek pair edition outcome is unconfirmed');
    authorPairReserved=true;
  }
  if(southOpen!==null){
    if(!southOpen.current('idle')||!knownSouthColdFormat()||dawnCreekTransactionState(db)!=='idle')
      throw Error('Native Creek–Kiln cold marker outcome unconfirmed');
    southReserved=true;
  }
  if(chapterEdition!==null){
    if(!openedChapterGrant('idle')||!ownsChapterEdition()||dawnCreekTransactionState(db)!=='idle')
      throw Error('Private Orchard chapter edition outcome is unconfirmed');
    chapterEditionReserved=true;
  }
  const terrain=buildCreekBayHydraulicTerrain(), side=terrain.engineSize;
  const inside=(x:number,y:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<terrain.width&&y<terrain.height;
  const scope=Object.freeze({...domain,mapVersion:MAP});
  const supplyScope=Object.freeze({...scope,regionKey:creek,supplyVersion:CREEK_SUPPLY_VERSION});
  let attachedWater:CreekLiveWater|null=null;
  const world=new WorldSim({sizeCells:side,roomId:creekRoomId,seed:0x7258,collision:true,mobs:true,wiring:false,camps:[],altars:[],
    archiveSink:null,regionAt:(x,y)=>inside(x,y)?creek:null,biomeAt:(x,y)=>inside(x,y)?'MEADOW':null,
    allowFluidAdvance:()=>validSave()&&attachedWater?.minimumSupply===true});
  const workPlan=planCreekSupplySites(MAP,(x,y)=>inside(x,y)?terrain.cells[y*side+x]:undefined);
  if(!workPlan)throw Error('Missing admitted Creek workshop footprint');
  for(let i=0;i<terrain.cells.length;i++){
    const x=i%side,y=Math.floor(i/side),t=terrain.cells[i]!;
    const cell=x===workPlan.bench.at[0]&&y===workPlan.bench.at[1]?{...t,obj:workPlan.bench.itemId}:t;
    world.setCell(x,y,cell);
    world.fluid.setCell(x,y,{elev:cell.elev,base:cell.base,solid:world.grid.isSolidAt(x,y),amount:terrain.initialAmounts[i]});
  }
  const writers=bindLowlandsWriters(db,domain,{[dawn]:roomId,[creek]:creekRoomId,[orchard]:orchardRoomId,
    ...(first?{[windpass]:first.roomId}:{}),...(southOpen?{[kiln]:southOpen.selection.roomId}:{})},version,openedSave,canWrite);
  const roomDb=writers.adapters[creek];
  const formalReservation=Object.freeze({installation,domain,ownerId,dawnRoomId:roomId,creekRoomId});
  const constructCreek=(clock:LowlandsOptions['clock'])=>new RoomRuntime({roomId:creekRoomId,ownerId:options.ownerId,clock,host:world,
    spawnOrigin:{x:terrain.entry[0]+.5,y:terrain.entry[1]+.5}},roomDb);
  const rt=formal===null?constructCreek(options.clock):buildWithOriginalFormalRoomClock(options.clock,()=>
    SqliteDb.prototype.connection.call(roomDb)===db&&originalFilePermitted()&&
    originalFormalReservationIsCurrent(db,formal.owner,formal.ingress,formalReservation)&&
    db.get('SELECT 1 FROM main.rooms LIMIT 1',[])===undefined&&
    db.get('SELECT 1 FROM main.room_players LIMIT 1',[])===undefined,constructCreek);
  function openOrchard(id:string){
    const scene=orchardMills?buildOrchardMillRaces():orchardFields?buildOrchardHighBank():buildOrchardValleyScene();
    const inside=(x:number,y:number)=>x>=0&&x<scene.width&&y>=0&&y<scene.height;
    const w=new WorldSim({sizeCells:scene.engineSize,roomId:id,seed:743,collision:true,mobs:false,wiring:false,
      camps:[],altars:[],archiveSink:null,regionAt:(x,y)=>inside(x,y)?orchard:null,
      biomeAt:(x,y)=>inside(x,y)?'VALLEY':null,allowFluidAdvance:()=>false});
    for(let i=0;i<scene.tiles.length;i++){
      const tile=scene.tiles[i]!,x=i%scene.engineSize,y=Math.floor(i/scene.engineSize);
      w.setCell(x,y,tile);
      w.fluid.setCell(x,y,{elev:tile.elev,base:tile.base,solid:w.grid.isSolidAt(x,y),
        amount:tile.elev===Elevation.DEEP?1000:0});
    }
    if(orchardFields)for(const {soil:[x,y],foot:[fx,fy]} of ORCHARD_PLOTS){
      if(w.grid.floorIdAt(x,y)!==301||w.grid.objIdAt(x,y)!==0||w.grid.isSolidAt(x,y)||
         w.grid.floorIdAt(fx,fy)!==302||w.grid.objIdAt(fx,fy)!==0||
         w.fluid.amountAt(fx,fy)!==0||w.fluid.amountAt(x,y)!==0)
        throw Error('Unconfirmed Orchard field or approach');
    }
    const room=new RoomRuntime({roomId:id,ownerId:options.ownerId,clock:options.clock,host:w,
      spawnOrigin:{x:scene.entry[0]+.5,y:scene.entry[1]+.5}},writers.adapters[orchard]);
    return {room,world:w,inside};
  }
  const high=orchardRoomId?openOrchard(orchardRoomId):null;
  const regions=createR2ProductionRegions(db,domain,()=>openedSave()?{db,domain}:null);
  const chapterScope:OrchardChapterScope|null=chapterEdition!==null&&high?Object.freeze({...domain,
    installation,roomId:high.room.id,mapVersion:ORCHARD_MAP,fields:ORCHARD_FIELDS,mills:ORCHARD_MILL_RACES}):null;
  let orchardChapter:ReturnType<typeof bindOrchardPersonalFirstChapter<S>>|null=null;
  function orchardChapterRead(s:S,root:OrchardChapterRoot,step:1|2|3|4,a?:Readonly<{actorId:string;visit:number}>){
    return chapterScope!==null&&openedChapterGrant('active')&&ownsInstallation('ready')&&
      ownsOrchardChapterRead(root,db,chapterScope,s,step,a);
  }
  const live:CreekLiveWater & {readonly world:WorldSim}={scope,world,terrainRevision:0,publicRevision:0,minimumSupply:false};
  attachedWater=live;
  const bodies=new Map<string,{visit:number;region:Area;body:DynamicBody}>();
  const originalFirstDawnAwaitingClose=new WeakMap<object,Readonly<{admission:J;actor:string}>>();
  let placing=false,draining=false;
  type ClosePhase='unsaved'|'saved'|'closed';
  const closing:Record<Area,ClosePhase>={[dawn]:'unsaved',[creek]:'unsaved',[orchard]:'unsaved',[windpass]:'unsaved',[kiln]:'unsaved'};
  const nativeAreas=():readonly Area[]=>activeSouth?[...areas,kiln]:activeWind?[...areas,windpass]:areas;
  let transferring:{actor:string;region:Area;visit:number;to:Area;passage?:Passage;stillCurrent?:()=>boolean}|null=null;
  let releaseSource:(()=>boolean)|undefined;
  // One selected observation may lend its already proven original native
  // foot/sample to the same old journal writer, not to another mark or action.
  let firstWestObservationAttempt:Readonly<{session:S;actor:string;mark:OriginalWestObservationMark;pin:CreekEarlyChapterPin;current:()=>boolean}>|null=null;
  type D2SelectionPin=Readonly<{actor:string;visit:1;frame:number;tick:number;
    position:Readonly<{x:number;y:number;z:number}>;body:DynamicBody;member:object;token:object;current:(inside:boolean)=>boolean}>;
  type D2ActionPin=Readonly<{visit:1;identity:D2SelectionPin;current:(inside:boolean)=>boolean;
    published:(publicRevision:number,terrainRevision:number)=>boolean;holdUnconfirmed():void}>;
  type D2Command=Readonly<{session:S;actor:string;action:OriginalCreekD2Action;kind:'act'|'settle';
    identity:D2SelectionPin;actionPin:D2ActionPin|null;ref:string;
    courierAccepted:boolean;postApproved:boolean;waterApproved:boolean}>;
  let selectedD2Command:D2Command|null=null,selectedD2NativeCall:D2Command|null=null;
  let ownD2Driver:ReturnType<typeof bindOriginalCreekOwnD2Driver<S>>|null=null,
    selectedD2NativeHeld:Readonly<{session:S;action:OriginalCreekD2Action;ref:string}>|null=null;
  const selectedD2Blocked=()=>selectedD2&&(selectedD2NativeHeld!==null||selectedD2Command!==null||ownD2Driver?.blocked()===true);
  function runtime(r:Area):RoomRuntime {
    return r===dawn?bound!.opening.runtime:r===creek?rt:r===orchard?high!.room:r===kiln?activeSouth!.port.room:activeWind!.port.room;
  }
  function sim(r:Area):WorldSim {
    return r===dawn?bound!.opening.world:r===creek?world:r===orchard?high!.world:r===kiln?activeSouth!.port.world:activeWind!.port.world;
  }
  function liveSouthKnown(){
    const phase=dawnCreekTransactionState(db);
    return phase!=='unknown'&&!!southOpen&&southOpen.current(phase)&&activeSouth?.nativeSaveKnown(phase==='active')===true;
  }
  function stand(r:Area,map:string,[x,y]:readonly[number,number],_a:string) {
    if(!openedSave()||map!==version[r]||(r===creek&&!inside(x,y))||(r===orchard&&!high?.inside(x,y))||
        (r===windpass&&(!activeWind?.inside(x,y)||!liveWindKnown()||!openedFirst()))||
        (r===kiln&&(x!==CREEK_KILN_SOUTH_LANDINGS[kiln].at[0]||y!==CREEK_KILN_SOUTH_LANDINGS[kiln].at[1]||!liveSouthKnown())))return false;
    const w=sim(r),c=w.grid.fieldsAt(x,y);
    return c.elev===Elevation.GROUND&&c.floor===2&&c.obj===0&&!w.grid.isSolidAt(x,y)&&w.fluid.amountAt(x,y)===0;
  }
  /** The selected first WEST carrier only. The ordinary gate/recovery tests
   * retain their original meaning, including an already committed arrival. */
  function westPhysicalSize(r:typeof dawn|typeof creek){
    return r===dawn?{width:32 as const,height:24 as const}:{width:96 as const,height:72 as const};
  }
  function westRealDryCell(r:typeof dawn|typeof creek,x:number,y:number){
    const w=sim(r),{width,height}=westPhysicalSize(r),{grid,fluid}=w;
    if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=width||y>=height||
        fluid.width!==w.sizeCells||fluid.height!==w.sizeCells||!grid.getChunk(Math.floor(x/CHUNK_W),Math.floor(y/CHUNK_W)))return false;
    const c=grid.fieldsAt(x,y),i=fluid.index(x,y);
    return c.elev===Elevation.GROUND&&c.base===BaseFluid.GRASS&&c.obj===0&&canEnter(null,c,0)&&
      // Dawn's existing constructor projects elevation/solid, not fluid
      // base. Its real packed terrain supplies the ground's base. Creek's
      // hydraulic constructor explicitly projects base as well.
      !grid.isSolidAt(x,y)&&fluid.elev[i]===c.elev&&(r===dawn||fluid.base[i]===c.base)&&
      fluid.solid[i]===0&&fluid.amountAt(x,y)===0;
  }
  function settledWestFoot(r:typeof dawn|typeof creek,actor:string,b:DynamicBody){
    const w=sim(r),physics=w.physics,live=w.vitalsOf(actor);
    if(!live||live.downed||!Number.isFinite(live.hp)||live.hp<=0||!w.terrainCollision||w.isPlayerAfk(actor)||physics.bodies.get(actor)!==b||b.id!==actor||b.radius!==RADIUS_PLAYER||
        !Number.isFinite(b.x)||!Number.isFinite(b.y)||b.z!==0||b.vz!==0||
        b.state!==BodyState.NORMAL||w.bodyStateOf(actor)!==BodyState.NORMAL||b.carriedBy!==null||b.carrying!==null||
        physics.groundZAt(b.x,b.y)!==0||physics.isBlockedAt(b.x,b.y,b.radius))return false;
    // Check the actual player's entire footprint, not just the centre tile.
    const range=b.radius;
    for(let y=Math.floor(b.y-range);y<=Math.floor(b.y+range);y++)for(let x=Math.floor(b.x-range);x<=Math.floor(b.x+range);x++){
      const dx=b.x-Math.max(x,Math.min(x+1,b.x)),dy=b.y-Math.max(y,Math.min(y+1,b.y));
      if(dx*dx+dy*dy<range*range&&!westRealDryCell(r,x,y))return false;
    }
    return true;
  }
  function firstWestScope(actor:string){
    return formal?.westFirst===true&&actor===ownerId&&actor===formal.owner.ownerId&&originalStandaloneJournalRead&&
      hasOriginalNodeSqliteAdapter(db)&&originalFilePermitted()&&areas.length===2;
  }
  function firstWestHistory(actor:string,region:Area,visit:number){
    if((region!==dawn&&region!==creek)||!firstWestScope(actor)||!bound)return null;
    const history=bound.bridge.pinOriginalWestFirstHistory(actor,region,visit);
    if(!history)return null;
    const current=()=>firstWestScope(actor)&&history()&&firstWestScope(actor);
    return current()?Object.freeze(Object.assign(current,{beforeTransfer:(request:string)=>
      firstWestScope(actor)&&history.beforeTransfer(request)&&firstWestScope(actor)})):null;
  }
  function absent(r:Area,actor:string) {
    const room=runtime(r),w=sim(r);
    return !room.members.has(actor)&&!room.playerState(actor)&&!w.physics.bodies.has(actor)&&!w.vitalsOf(actor);
  }
  function padFree(r:Area,[x,y]:readonly[number,number],placed?:object) {
    const physics=sim(r).physics;
    const cx=x+.5,cy=y+.5;
    if(physics.isBlockedAt(cx,cy,RADIUS_PLAYER))return false;
    // Preserve native same-cell exclusion, including non-members. A neighbouring
    // circle can also overlap the new body and push it away on its first tick.
    for(const b of physics.bodies.values()) {
      if(b===placed)continue;
      if(!Number.isFinite(b.x)||!Number.isFinite(b.y)||!Number.isFinite(b.z)||
          !Number.isFinite(b.radius)||b.radius<=0)return false;
      if(Math.floor(b.x)===x&&Math.floor(b.y)===y)return false;
      if(Math.abs(b.z)<=Math.max(RADIUS_PLAYER,b.radius)&&Math.hypot(b.x-cx,b.y-cy)<RADIUS_PLAYER+b.radius)return false;
    }
    return true;
  }
  function arrivalClear(r:Area,foot:readonly[number,number],actor:string) {
    return absent(r,actor)&&padFree(r,foot);
  }
  // The only alternative to the original H centre is the original south
  // shoulder, on an actual Orchard -> Creek return while H is occupied.
  const orchardReturnShoulder:readonly (readonly[number,number])[]=[
    [4,16],[4,17],[5,17],[6,17],[7,17],[8,17],[9,17],[10,17],
  ];
  function occupiedOrchardReturnClear(actor:string,reconcilingCheckedShoulder:boolean) {
    if(!high)return false;
    const {world:w,room}=high, physics=w.physics;
    const own=physics.bodies.get(actor), current=bodies.get(actor);
    if(!own||own.id!==actor||own.radius!==RADIUS_PLAYER||own.z!==0||
        !Number.isFinite(own.x)||!Number.isFinite(own.y)||
        Math.floor(own.x)!==4||Math.floor(own.y)!==16||
        current?.region!==orchard||current.body!==own)return false;
    const originalDry=(foot:readonly[number,number])=>
      stand(orchard,ORCHARD_MAP,foot,actor)&&w.grid.fieldsAt(...foot).base===BaseFluid.GRASS;
    const h=[10,16] as const;
    try {
      if(!originalDry(h))return false;
      let occupantStillCurrent:(()=>boolean)|undefined;
      if(!reconcilingCheckedShoulder){
        const blockers=[...physics.bodies.values()].filter(b=>b!==own&&Math.floor(b.x)===h[0]&&Math.floor(b.y)===h[1]);
        if(blockers.length!==1)return false;
        const occupant=blockers[0]!;
        const occupantVisit=bodies.get(occupant.id), v=w.vitalsOf(occupant.id);
        if(occupant.z!==0||occupant.radius!==RADIUS_PLAYER||physics.bodies.get(occupant.id)!==occupant||
            !occupantVisit||occupantVisit.region!==orchard||occupantVisit.body!==occupant||
            room.members.get(occupant.id)?.connected!==true||!v||v.downed||!Number.isFinite(v.hp)||v.hp<=0||
            !writers.current(occupant.id,orchard,occupantVisit.visit)||!padFree(orchard,h,occupant))return false;
        // A retained body can look connected locally during an unknown carrier
        // state. Only the existing verified live session and visit prove H.
        const session=authority.currentSessionOf(occupant.id);
        if(session===null)return false;
        const liveSeat=seat(session);
        if(!liveSeat||liveSeat.actorId!==occupant.id||liveSeat.region!==orchard||
            liveSeat.visit!==occupantVisit.visit)return false;
        occupantStillCurrent=()=>authority.currentSessionOf(occupant.id)===session&&physics.bodies.get(occupant.id)===occupant;
      }
      if(!orchardReturnShoulder.every(foot=>originalDry(foot)&&padFree(orchard,foot,own)))return false;

      let x=own.x,y=own.y;
      for(const [tx,ty] of orchardReturnShoulder){
        const endX=tx+.5,endY=ty+.5,dx=endX-x,dy=endY-y,len2=dx*dx+dy*dy;
        // Inflate samples by half the step: every point of the original
        // segment must have room for the native player circle between samples.
        const samples=8,radius=RADIUS_PLAYER+Math.sqrt(len2)/(2*samples);
        for(let n=0;n<=samples;n++){
          if(physics.isBlockedAt(x+dx*n/samples,y+dy*n/samples,radius))return false;
        }
        for(const b of physics.bodies.values()){
          if(b===own)continue;
          if(Math.abs(b.z)>Math.max(RADIUS_PLAYER,b.radius))continue;
          const u=len2===0?0:Math.max(0,Math.min(1,((b.x-x)*dx+(b.y-y)*dy)/len2));
          if(Math.hypot(b.x-(x+u*dx),b.y-(y+u*dy))<RADIUS_PLAYER+b.radius)return false;
        }
        x=endX;y=endY;
      }
      return reconcilingCheckedShoulder||occupantStillCurrent?.()===true;
    } catch {return false;}
  }
  type OrchardReturnBankCheck=false|'current'|'checked-shoulder';
  function checkedBanks(actor:string, orchardReturn:OrchardReturnBankCheck=false) {
    if(!high||!regions.accepts(creek,MAP)||!regions.accepts(orchard,ORCHARD_MAP))return null;
    let south=false;
    const clear=dryBankPaths((r,foot)=>stand(r,version[r],foot,actor)&&padFree(r,foot,sim(r).physics.bodies.get(actor)),
      orchardReturn?()=>south=occupiedOrchardReturnClear(actor,orchardReturn==='checked-shoulder'):undefined);
    return clear?(south?'south':'original'):null;
  }
  function banksClear(actor:string,returningFromOrchard=false){
    return checkedBanks(actor,returningFromOrchard?'current':false)!==null;
  }
  function verifiedSeat(s:S) {
    if(draining)return null;
    const a=authority.seatOf(s);
    if(!a||!same(a,domain)||!key(a.actorId)||((southOpen!==null||localK!==null)&&a.actorId!==ownerId)||
        authority.currentSessionOf(a.actorId)!==s)return null;
    const b=bodies.get(a.actorId);
    return b&&b.visit===a.visit&&b.region===a.region&&sim(b.region).physics.bodies.get(a.actorId)===b.body&&
      writers.current(a.actorId,a.region,a.visit)?a:null;
  }
  function seat(s:S) {
    if(!bound||windLoop?.blocked()||southLoop?.blocked()||!validSave()||!bound.bridge.allowsLiveBody(s))return null;
    return verifiedSeat(s);
  }
  function crew(s:S) {const a=seat(s);return a?.region===creek?a:null;}
  /** Positive selected D2 proof. Keep the earlier formal owner and actual
   * first WEST carrier. This never authorizes D1/D3, public water or a new seat. */
  function ownD2Header(a:string,inside:boolean){
    return selectedD2&&!!formal&&formal.owner.d2Edition===ORIGINAL_CREEK_OWN_D2_POST&&a===ownerId&&
      firstWestScope(a)&&isOriginalFormalD2SelectedRaw(db)&&isOriginalFormalD2NativeRaw(db)&&
      isActualOriginalD2ConnectionAuthority(authority,db,formal.ingress,formal.owner)&&
      originalFormalMiddlewareIsCurrent(formal.ingress,db,domain)&&originalFormalClaimIsCurrent(db,formal.owner,inside)&&
      readOriginalNodeSqliteNativeTransactionActive(db)===inside&&dawnCreekTransactionState(db)===(inside?'active':'idle');
  }
  /** The old first WEST history reader is idle-only; capture its exact
   * immutable source, including the schema and the real first physical
   * arrival, then compare the same words in the later actual D2 root.
   * A D2 action never uses the separate active crossing-only proof. */
  function ownD2HistoryWords(a:string,inside:boolean){
    try{
      if(!ownD2Header(a,inside))return null;
      const names=['r2_dawn_creek_active_visit','r2_dawn_creek_physical_crossing'];
      const schemas=db.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE tbl_name IN (?,?) ORDER BY name',names);
      const params=[domain.worldSaveId,domain.saveEpoch,domain.contentRevision,a];
      const visits=db.all('SELECT * FROM main.r2_dawn_creek_active_visit WHERE world_save=? AND save_epoch=? AND content_rev=? AND actor=? LIMIT 2',params);
      const crossings=db.all('SELECT id,visit,source,destination,old_map,new_map,request_id FROM main.r2_dawn_creek_physical_crossing WHERE world_save=? AND save_epoch=? AND content_rev=? AND actor=? ORDER BY visit LIMIT 2',params);
      const row=visits[0],crossing=crossings[0],data=db.get('PRAGMA main.data_version',[])?.data_version,
        schema=db.get('PRAGMA main.schema_version',[])?.schema_version;
      if(visits.length!==1||row?.region!==creek||row.visit!==1||row.map!==MAP||
         crossings.length!==1||
         db.get('SELECT COUNT(*) AS n FROM main.r2_dawn_creek_active_visit',[])?.n!==1||
         db.get('SELECT COUNT(*) AS n FROM main.r2_dawn_creek_physical_crossing',[])?.n!==1||crossing?.visit!==1||crossing.source!==dawn||crossing.destination!==creek||
         crossing.old_map!==version[dawn]||crossing.new_map!==MAP||
         ![data,schema].every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)||
         !ownD2Header(a,inside))return null;
      return JSON.stringify([schemas,visits,crossings,data,schema]);
    }catch{return null;}
  }
  function pinOwnD2Selected(s:S,a:string):D2SelectionPin|null {
    try{
      if(!ownD2Header(a,false)||firstWestObservationInvoking||firstWestObservationHeld!==null||
         draining||retired||placing||transferring||arrivalUnconfirmed||!canWrite())return null;
      const seatAtRead=crew(s);
      if(seatAtRead?.actorId!==a||seatAtRead.visit!==1)return null;
      const history=firstWestHistory(a,creek,1),local=bodies.get(a),member=rt.members.get(a),
        physics=world.physics,body=physics.bodies.get(a),state=rt.state,frame=world.frame,tick=state.meta.tick,
        at=world.playerPosition(a);
      if(!history||!local||local.region!==creek||local.visit!==1||local.body!==body||!body||
         !member?.connected||member.userId!==a||member.role!==RoomRole.OWNER||rt.members.size!==1||
         world.playerCount!==1||!at||![at.x,at.y,at.z].every(Number.isFinite)||
         ![frame,tick].every(n=>Number.isSafeInteger(n)&&n>=0))return null;
      const file=pinOriginalCreekWitnessFile(db),generation=rt.pinNativeCreekWitnessActor(roomDb,world,a),
        writer=writers.pinCreekWitnessWriter(a,1),position=Object.freeze({x:at.x,y:at.y,z:at.z});
      if(!file||!generation||!writer||!history())return null;
      const ancestry=ownD2HistoryWords(a,false);
      if(ancestry===null||!history())return null;
      const pure=(inside:boolean)=>{
        try{
          const command=selectedD2Command;
          if(command!==null&&(command.session!==s||command.actor!==a||
              !isActualOriginalD2ConnectionInvocation(authority,db,s,a,command.action,command.ref,command.kind,inside)))return false;
          if(!ownD2Header(a,inside)||firstWestObservationInvoking||firstWestObservationHeld!==null||
             retired||draining||placing||transferring||arrivalUnconfirmed||!canWrite()||
             !ownsInstallation('ready')||!exactCreekWitnessInstallation()||!file(inside)||!generation()||!writer(inside)||
             rt.status!==RoomStatus.OPEN||rt.state!==state||rt.state.meta.tick!==tick||world.frame!==frame||
             world.physics!==physics||rt.worldSaveHost!==world||rt.db!==roomDb||SqliteDb.prototype.connection.call(roomDb)!==db||
             rt.id!==creekRoomId||world.roomId!==creekRoomId||scope.mapVersion!==MAP||world.sizeCells!==96||world.worldSeed!==0x7258||
             bodies.get(a)!==local||physics.bodies.get(a)!==body||rt.members.get(a)!==member||!member.connected||
             member.role!==RoomRole.OWNER||rt.members.size!==1||world.playerCount!==1||
             ownD2HistoryWords(a,inside)!==ancestry)return false;
          const p=world.playerPosition(a);
          return !!p&&p.x===position.x&&p.y===position.y&&p.z===position.z&&body.x===position.x&&
            body.y===position.y&&body.z===position.z&&generation()&&writer(inside)&&ownD2Header(a,inside);
        }catch{return false;}
      };
      const current=(inside:boolean)=>{
        if(inside)return pure(true);
        if(!pure(false)||!history())return false;
        const now=crew(s);
        return now?.actorId===a&&now.visit===1&&authority.currentSessionOf(a)===s&&history()&&pure(false);
      };
      if(!current(false))return null;
      const token=Object.freeze({});
      actualOriginalD2SelectionPins.set(token,Object.freeze({raw:db,session:s,actor:a,current}));
      return Object.freeze({actor:a,visit:1 as const,frame,tick,position,body,member,token,current});
    }catch{return null;}
  }
  /** Existing actual old work range, and the real current full dry foot.
   * The original native movement between stations, including #381 bridges,
   * is untouched. The (61,48) nursery is water, not a standing coordinate. */
  function ownD2OriginalFoot(pin:D2SelectionPin,action:OriginalCreekD2Action){
    try{
      const {actor,body,position:p}=pin,grid=world.grid,fluid=world.fluid,r=RADIUS_PLAYER;
      if(body.x!==p.x||body.y!==p.y||body.z!==p.z||p.z!==0||
         !planFormalCreekPostStations(MAP,(x,y)=>grid.fieldsAt(x,y),(x,y)=>fluid.amountAt(x,y),true)||
         !hasOriginalFormalCreekPostSchema(db))return false;
      const registered=db.all('SELECT map,station_pack FROM main.r2_creek_post_installation WHERE world_save=? AND save_epoch=? AND content_rev=? LIMIT 2',
        [domain.worldSaveId,domain.saveEpoch,domain.contentRevision]);
      if(registered.length!==1||registered[0]?.map!==MAP||registered[0]?.station_pack!==CREEK_POST_STATIONS_VERSION)return false;
      // Original unused P return intentionally did not require living work
      // vitals/NORMAL. The real same native owner at its original dry P
      // may return even after work permission is withdrawn. No new move.
      if(action==='post-return-unused'){
        const [x,y]=CREEK_POST_STATIONS.intake.foot,cell=grid.fieldsAt(x,y),old=terrain.cells[y*side+x];
        return Math.floor(p.x)===x&&Math.floor(p.y)===y&&!!old&&packTile(old)===packTile(cell)&&
          cell.elev===Elevation.GROUND&&!grid.isSolidAt(x,y)&&fluid.amountAt(x,y)===0;
      }
      if(!settledWestFoot(creek,actor,body))return false;
      for(let y=Math.floor(p.y-r);y<=Math.floor(p.y+r);y++)for(let x=Math.floor(p.x-r);x<=Math.floor(p.x+r);x++){
        const dx=Math.max(x-p.x,0,p.x-x-1),dy=Math.max(y-p.y,0,p.y-y-1);
        if(dx*dx+dy*dy>=r*r)continue;
        if(!inside(x,y))return false;
        const old=terrain.cells[y*side+x],t=grid.fieldsAt(x,y);
        if(!old||old.elev!==Elevation.GROUND||old.base!==BaseFluid.GRASS||old.obj!==0||old.wire!==0||
           (action!=='accept-courier'&&action!=='witness-minimum'&&old.floor!==2)||
           packTile(t)!==packTile(old))return false;
      }
      if(action==='accept-courier'){
        const node=CREEK_BAY_GRAYBOX.nodes.find(n=>n.id==='post-office'&&n.domain==='public');
        return !!node&&Math.hypot(p.x-node.at[0]-.5,p.y-node.at[1]-.5)<=2.5;
      }
      if(action==='witness-minimum'){
        const water=CREEK_BAY_GRAYBOX.water,nursery=water.recipients[1],current=grid.fieldsAt(Math.floor(p.x),Math.floor(p.y)),
          g=readCreekBayHydraulicGauges(fluid);
        return !!nursery&&nursery.id==='nursery'&&Math.hypot(p.x-nursery.at[0]-.5,p.y-nursery.at[1]-.5)<=4&&
          current.floor===2&&live.minimumSupply===true&&live.publicRevision===1&&live.terrainRevision===1&&
          creekBayDownstreamInRange(g)&&fluid.kindAt(...water.split.at)===FluidKind.WATER&&
          water.recipients.slice(0,2).every(t=>fluid.kindAt(...t.at)===FluidKind.WATER);
      }
      const station=action==='post-pickup'?CREEK_POST_STATIONS.intake:
        action==='post-stamp'?CREEK_POST_STATIONS.stamp:
        action==='post-receive'||action==='post-open-sluice'?CREEK_POST_STATIONS.receive:null;
      return !!station&&Math.floor(p.x)===station.foot[0]&&Math.floor(p.y)===station.foot[1];
    }catch{return false;}
  }
  function pinOwnD2Action(s:S,a:string,action:OriginalCreekD2Action):D2ActionPin|null {
    const identity=pinOwnD2Selected(s,a);
    if(!identity||!ownD2OriginalFoot(identity,action))return null;
    const grid=world.grid,fluid=world.fluid,publicRev=live.publicRevision,terrainRev=live.terrainRevision,minimum=live.minimumSupply;
    const current=(inside:boolean)=>identity.current(inside)&&world.grid===grid&&world.fluid===fluid&&
      live.publicRevision===publicRev&&live.terrainRevision===terrainRev&&live.minimumSupply===minimum&&
      ownD2OriginalFoot(identity,action)&&identity.current(inside);
    // Only the original successful U publisher may replace its two native
    // water objects. This is post-publication read confirmation, never a gate.
    const published=(publicRevision:number,terrainRevision:number)=>action==='post-open-sluice'&&
      publicRev===0&&terrainRev===0&&!minimum&&publicRevision===1&&terrainRevision===1&&
      identity.current(false)&&live.minimumSupply&&live.publicRevision===publicRevision&&live.terrainRevision===terrainRevision&&
      world.grid!==grid&&world.fluid!==fluid&&ownD2OriginalFoot(identity,action)&&identity.current(false);
    return current(false)?Object.freeze({visit:1 as const,current,published,identity,
      holdUnconfirmed(){const command=selectedD2Command;
        if(command&&command===selectedD2NativeCall&&command.action==='post-open-sluice'&&command.actionPin?.identity===identity)
          selectedD2NativeHeld=Object.freeze({session:command.session,action:command.action,ref:command.ref});}}):null;
  }
  function selectedD2Seat(s:S){
    if(!selectedD2)return crew(s);
    const phase=dawnCreekTransactionState(db);
    if(phase==='active'){
      const c=selectedD2Command;
      return c?.session===s&&c===selectedD2NativeCall&&c.identity.current(true)?
        Object.freeze({...domain,actorId:c.actor,region:creek as typeof creek,visit:1}):null;
    }
    const a=phase==='idle'?crew(s):null;
    return a?.actorId===ownerId&&a.visit===1&&ownD2Header(a.actorId,false)?a:null;
  }
  function selectedD2WaterPin(s:S,a:string,inside:boolean){
    const c=selectedD2Command;
    return c?.session===s&&c===selectedD2NativeCall&&c.actor===a&&c.kind==='act'&&c.waterApproved&&
      (c.action==='post-receive'||c.action==='post-open-sluice')&&
      c.actionPin?.current(inside)===true&&isActualOriginalSelectedCourierWaterPin(c.actionPin,db,world,a,s,live)?c.actionPin:null;
  }
  function currentD2PostWork(s:S,a:string,op:'pickup'|'stamp'|'receive'|'return',inside:boolean){
    const command=selectedD2Command;
    const action:OriginalCreekD2Action=op==='return'?'post-return-unused':op==='pickup'?'post-pickup':
      op==='stamp'?'post-stamp':'post-receive';
    return !!command&&command===selectedD2NativeCall&&command.kind==='act'&&command.session===s&&command.actor===a&&
      command.action===action&&(op==='return'||command.postApproved&&command.courierAccepted)&&
      command.actionPin?.current(inside)===true;
  }
  /** Private native call window. Only the new selected driver dispatches the
   * original lower verb; a journal-only settlement/read cannot mint a U pin. */
  function runSelectedD2Native<T>(s:S,action:OriginalCreekD2Action,run:()=>T):T|undefined{
    const command=selectedD2Command,p=command?.actionPin;
    if(!command||!p||selectedD2NativeCall!==null||command.kind!=='act'||command.session!==s||
       command.action!==action||!command.identity.current(false)||!p.current(false)||
       (action!=='post-return-unused'&&(!command.postApproved||!command.courierAccepted))||
       ((action==='post-receive'||action==='post-open-sluice')&&!command.waterApproved))return undefined;
    const postOp:OriginalD2PostVerb|null=action==='post-pickup'?'pickup':action==='post-stamp'?'stamp':
      action==='post-receive'?'receive':action==='post-return-unused'?'return':null;
    if(postOp!==null&&selectedD2PostAuthority===null)return undefined;
    selectedD2NativeCall=command;
    const water=action==='post-receive'||action==='post-open-sluice';
    if(action==='post-receive'||action==='post-open-sluice')
      actualOriginalSelectedCourierWaterPins.set(p,Object.freeze({raw:db,world,actor:command.actor,session:s,waterRoom:live,
        action,requestId:action==='post-open-sluice'?'d2-own:'+command.ref:null,
        current:()=>selectedD2Command===command&&selectedD2NativeCall===command}));
    if(postOp!==null&&selectedD2PostAuthority!==null)
      actualOriginalD2PostInvocations.set(selectedD2PostAuthority,Object.freeze({raw:db,world,actor:command.actor,session:s,
        op:postOp,current:(inside:boolean)=>currentD2PostWork(s,command.actor,postOp,inside)}));
    try{return run();}
    finally{
      if(water)actualOriginalSelectedCourierWaterPins.delete(p);
      if(postOp!==null&&selectedD2PostAuthority!==null)actualOriginalD2PostInvocations.delete(selectedD2PostAuthority);
      selectedD2NativeCall=null;
    }
  }
  function pinOwnD2AppliedWater(s:S,requestId:string){
    if(!/^d2-own:[0-9a-f]{32}$/.test(requestId))return null;
    const at=pinOwnD2Action(s,ownerId,'post-open-sluice');
    if(!at||live.publicRevision!==1||live.terrainRevision!==1||live.minimumSupply!==true)return null;
    const image=repair.pinOriginalCourierCommissionImage(ownerId,1,1,requestId);
    const current=(inside:boolean)=>!!image&&at.current(inside)&&image(inside)&&at.current(inside);
    return current(false)?Object.freeze({current}):null;
  }
  function liveOwnD2PublicRevision(s:S):0|1|null{
    const pin=pinOwnD2Selected(s,ownerId);
    if(!pin||!pin.current(false)||live.world!==world||live.scope!==scope)return null;
    const revision=live.publicRevision===0&&live.terrainRevision===0&&!live.minimumSupply?0:
      live.publicRevision===1&&live.terrainRevision===1&&live.minimumSupply===true?1:null;
    return revision!==null&&pin.current(false)?revision:null;
  }

  const maintenanceVisit:CreekMaintenanceVisitAuthority<S>=Object.freeze({
    roomId:creekRoomId,
    ownVisit(s:S,a:string,phase:'idle'|'active'){
      if(dawnCreekTransactionState(db)!==phase||rt.status!==RoomStatus.OPEN||
         world.roomId!==creekRoomId||rt.id!==creekRoomId||scope.mapVersion!==MAP)return null;
      const active=crew(s),body=bodies.get(a),member=rt.members.get(a),physics=world.physics;
      const vital=world.vitalsOf(a),frame=world.frame;
      if(active?.actorId!==a||!Number.isSafeInteger(active.visit)||active.visit<1||
         body?.region!==creek||body.visit!==active.visit||physics.bodies.get(a)!==body.body||
         member?.connected!==true||member.userId!==a||!vital||vital.downed||!Number.isFinite(vital.hp)||vital.hp<=0)return null;
      const final=crew(s);
      return final?.actorId===a&&final.visit===active.visit&&rt.status===RoomStatus.OPEN&&rt.members.get(a)===member&&
        member.connected&&bodies.get(a)===body&&world.physics===physics&&physics.bodies.get(a)===body.body&&
        world.frame===frame&&dawnCreekTransactionState(db)===phase?Object.freeze({visit:active.visit,frame}):null;
    },
  });
  function pinOwnMinimumWitness(s:S,a:string):CreekMinimumWitnessPin|null {
    const selected=selectedD2?selectedD2Command:null;
    if(selectedD2&&(!selected||selected.kind!=='act'||selected.session!==s||selected.actor!==a||
       selected.action!=='witness-minimum'||selectedD2NativeCall!==null||selected.actionPin?.current(false)!==true))return null;
    if(dawnCreekTransactionState(db)!=='idle')return null;
    const active=crew(s);
    if(active?.actorId!==a||!Number.isSafeInteger(active.visit)||active.visit<1)return null;
    const b=bodies.get(a), member=rt.members.get(a), physics=world.physics, grid=world.grid, fluid=world.fluid;
    const p=world.playerPosition(a), state=rt.state, tick=state.meta.tick, frame=world.frame;
    const revision=live.publicRevision, terrainRevision=live.terrainRevision;
    if(b?.region!==creek||b.visit!==active.visit||physics.bodies.get(a)!==b.body||
       member?.connected!==true||member.userId!==a||rt.id!==creekRoomId||world.roomId!==creekRoomId||
       !p||p.z!==0||!Number.isFinite(p.x)||!Number.isFinite(p.y)||!Number.isSafeInteger(revision)||revision<1)return null;
    const w=CREEK_BAY_GRAYBOX.water,target=w.recipients[1]!.at,x=Math.floor(p.x),y=Math.floor(p.y);
    if(!inside(x,y)||Math.hypot(p.x-target[0]-.5,p.y-target[1]-.5)>4||
       rt.worldSaveHost!==world||rt.db!==roomDb||roomDb.connection()!==db)return null;
    const generation=rt.pinNativeCreekWitnessActor(roomDb,world,a);
    const nativeRoot=pinOriginalCreekWitnessFile(db);
    const writer=writers.pinCreekWitnessWriter(a,active.visit);
    if(!generation||!nativeRoot||!writer)return null;
    const reading=readCreekBayHydraulicGauges(fluid);
    // The explicitly selected original two-room service only. A historical
    // replay is not a new witness and never goes through this live meter.
    // Range stays the old read zone: the gauge is in a retained rock-banked
    // channel, not a direct line of sight through its old rock.
    const stance=()=>{
      if(formal===null)return true;
      const body=b.body, original=terrain.cells[y*side+x],cell=grid.fieldsAt(x,y);
      return body.id===a&&body.state===BodyState.NORMAL&&world.bodyStateOf(a)===BodyState.NORMAL&&
        body.carriedBy===null&&body.carrying===null&&body.z===0&&body.vz===0&&body.radius===RADIUS_PLAYER&&
        world.terrainCollision===true&&physics.groundZAt(p.x,p.y)===0&&
        hasCreekPostWorkVitals(world,a)&&original?.elev===Elevation.GROUND&&original.base===BaseFluid.GRASS&&
        original.floor===2&&original.obj===0&&cell.elev===original.elev&&cell.base===original.base&&
        cell.floor===original.floor&&cell.obj===original.obj&&!physics.isBlockedAt(p.x,p.y,body.radius);
    };
    // Engine references/readers only; never ask external authority while the chapter owns the root.
    const current=(inRoot:boolean)=>{
      if(selectedD2&&(selectedD2Command!==selected||selectedD2NativeCall!==null||
         selected?.actionPin?.current(inRoot)!==true))return false;
      if(dawnCreekTransactionState(db)!==(inRoot?'active':'idle')||retired||draining||placing||transferring||
         kDrySealInvoking||!canWrite()||windLoop?.blocked()===true||rt.status!==RoomStatus.OPEN||
         rt.state!==state||rt.state.meta.tick!==tick||world.frame!==frame||world.physics!==physics||
         world.grid!==grid||world.fluid!==fluid||bodies.get(a)!==b||physics.bodies.get(a)!==b.body||
         rt.members.get(a)!==member||!member.connected||rt.worldSaveHost!==world||rt.db!==roomDb||
         roomDb.connection()!==db||!live.minimumSupply||live.publicRevision!==revision||live.terrainRevision!==terrainRevision||
         !generation()||!nativeRoot(inRoot)||!exactCreekWitnessInstallation()||!writer(inRoot))return false;
      const actual=world.playerPosition(a),g=readCreekBayHydraulicGauges(fluid);
      return !!actual&&actual.x===p.x&&actual.y===p.y&&actual.z===p.z&&grid.fieldsAt(x,y).elev===Elevation.GROUND&&
        !grid.isSolidAt(x,y)&&fluid.amountAt(x,y)===0&&creekBayDownstreamInRange(g)&&
        g.homes===reading.homes&&g.nursery===reading.nursery&&g.split===reading.split&&
        fluid.kindAt(...w.split.at)===FluidKind.WATER&&w.recipients.slice(0,2).every(r=>fluid.kindAt(...r.at)===FluidKind.WATER)&&
        stance()&&generation()&&dawnCreekTransactionState(db)===(inRoot?'active':'idle');
    };
    return current(false)?Object.freeze({revision,current}):null;
  }
  /** Keep the expressly ephemeral old assembly; unknown file identity never falls back. */
  function explicitMemoryCreekChapter(){
    try {
      if(db.nativeTransactionStatusSupported!==true||dawnCreekTransactionState(db)!=='idle')return false;
      const names=db.all('PRAGMA database_list',[]),main=names.find(r=>r.name==='main');
      return names.filter(r=>r.name==='main').length===1&&names.every(r=>r.name==='main'||r.name==='temp')&&
        (main?.file===''||main?.file===':memory:');
    }catch{return false;}
  }
  /** Reaffirm the original two-room native visit for the existing own journal
   * report. This neither opens a reader/room nor grants an action or crossing. */
  function pinOwnStandaloneJournalRead(s:S,a:string):(()=>boolean)|null {
    if(dawnPrivate!==null||!hasOriginalNodeSqliteAdapter(db)||dawnCreekTransactionState(db)!=='idle')return null;
    const seatAtRead=crew(s);
    if(seatAtRead?.actorId!==a||!Number.isSafeInteger(seatAtRead.visit)||seatAtRead.visit<1)return null;
    const visit=seatAtRead.visit,local=bodies.get(a),physics=world.physics,member=rt.members.get(a),
      state=rt.state,tick=state.meta.tick,frame=world.frame;
    if(local?.region!==creek||local.visit!==visit||physics.bodies.get(a)!==local.body||
        member?.connected!==true||member.userId!==a||rt.id!==creekRoomId||world.roomId!==creekRoomId||
        SqliteDb.prototype.connection.call(roomDb)!==db)return null;
    const generation=rt.pinNativeCreekWitnessActor(roomDb,world,a),file=pinOriginalCreekWitnessFile(db),
      writer=writers.pinCreekWitnessWriter(a,visit);
    const dataVersion=db.get('PRAGMA main.data_version',[])?.data_version;
    if(!generation||!file||!writer||typeof dataVersion!=='number'||!Number.isSafeInteger(dataVersion))return null;
    const current=()=>!retired&&!arrivalUnconfirmed&&!placing&&!transferring&&!draining&&canWrite()&&
      rt.status===RoomStatus.OPEN&&rt.state===state&&rt.state.meta.tick===tick&&world.frame===frame&&
      world.physics===physics&&bodies.get(a)===local&&physics.bodies.get(a)===local.body&&
      rt.members.get(a)===member&&member.connected&&rt.worldSaveHost===world&&rt.db===roomDb&&
      SqliteDb.prototype.connection.call(roomDb)===db&&file(false)&&exactCreekWitnessInstallation()&&
      generation()&&writer(false)&&db.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&
      hasOriginalNodeSqliteAdapter(db)&&dawnCreekTransactionState(db)==='idle';
    if(!current())return null;
    const still=crew(s);
    // The last authority callback is above. A synchronous reentry cannot
    // substitute another member, writer, visit, file or read result.
    return still?.actorId===a&&still.visit===visit&&current()?current:null;
  }
  const originalStandaloneJournalRead=orchardRoomId===undefined&&chosen===null&&authorPair===null&&southOpen===null&&dawnPrivate===null&&
    options.recoverCreekRouteIndex===undefined&&!(hasOriginalNodeSqliteAdapter(db)&&explicitMemoryCreekChapter());
  const originalFirstWaterJournalRetry=originalStandaloneJournalRead&&areas.length===2&&formal?.westFirst!==true&&hasOriginalNodeSqliteAdapter(db);
  /** Shared current native identity only; each existing route checks its own
   * distinct historical original receipt. Never a gate/sluice operation, live
   * station check or evidence that the old work happened on this visit. */
  function pinOwnFirstWaterJournalRetry(s:S,a:string):CreekFirstWaterJournalRetryPin|null {
    if(!originalFirstWaterJournalRetry||dawnCreekTransactionState(db)!=='idle')return null;
    const active=crew(s);
    if(active?.actorId!==a||!Number.isSafeInteger(active.visit)||active.visit<1)return null;
    const visit=active.visit,local=bodies.get(a),physics=world.physics,member=rt.members.get(a),
      state=rt.state,tick=state.meta.tick,frame=world.frame,grid=world.grid,fluid=world.fluid;
    if(local?.region!==creek||local.visit!==visit||physics.bodies.get(a)!==local.body||
       member?.connected!==true||member.userId!==a||rt.id!==creekRoomId||world.roomId!==creekRoomId||
       rt.worldSaveHost!==world||rt.db!==roomDb||SqliteDb.prototype.connection.call(roomDb)!==db)return null;
    const generation=rt.pinNativeCreekWitnessActor(roomDb,world,a),file=pinOriginalCreekWitnessFile(db),
      writer=writers.pinCreekWitnessWriter(a,visit),dataVersion=db.get('PRAGMA main.data_version',[])?.data_version;
    if(!generation||!file||!writer||typeof dataVersion!=='number'||!Number.isSafeInteger(dataVersion))return null;
    const current=(inside:boolean)=>
      originalFirstWaterJournalRetry&&!retired&&!arrivalUnconfirmed&&!placing&&!transferring&&!draining&&!kDrySealInvoking&&canWrite()&&
      rt.status===RoomStatus.OPEN&&rt.state===state&&rt.state.meta.tick===tick&&world.frame===frame&&world.grid===grid&&world.fluid===fluid&&
      world.physics===physics&&bodies.get(a)===local&&local.region===creek&&local.visit===visit&&physics.bodies.get(a)===local.body&&
      rt.members.get(a)===member&&member.connected&&rt.worldSaveHost===world&&rt.db===roomDb&&
      SqliteDb.prototype.connection.call(roomDb)===db&&file(inside)&&exactCreekWitnessInstallation()&&
      generation()&&writer(inside)&&db.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&
      readOriginalNodeSqliteNativeTransactionActive(db)===inside&&dawnCreekTransactionState(db)===(inside?'active':'idle');
    if(!current(false))return null;
    const still=crew(s);
    return still?.actorId===a&&still.visit===visit&&current(false)?Object.freeze({visit,current}):null;
  }
  const routeChangeIsClear=(a:string,to:'repair'|'courier'|'ecology')=>
    (to!=='courier'||post?.allowsWork()===true)&&(!post||!post.blocksRouteChange(a))&&
    !workshop.authority.hasHeldHandoff(a);
  function ownNativeSwitchAccess(s:S,a:string,_from:'repair'|'courier'|'ecology',to:'repair'|'courier'|'ecology'):CreekNativeSwitchAccess|null {
    if(dawnCreekTransactionState(db)!=='idle'||!routeChangeIsClear(a,to)||crew(s)?.actorId!==a||
       dawnCreekTransactionState(db)!=='idle')return null;
    return post===null?'no-post':'mounted-post';
  }
  function pinOwnEarlyChapterAction(s:S,a:string,operation:CreekNativeStoryBodyOperation|
      Readonly<{kind:'d2-original-return'|'d2-original-reclaim'|'d3-original-return-rack'}>):CreekEarlyChapterPin|null {
    if(dawnCreekTransactionState(db)!=='idle')return null;
    const selectedObservation=firstWestObservationAttempt;
    if(selectedObservation!==null){
      return formal?.westObserve===true&&formal.westFirst&&selectedObservation.session===s&&selectedObservation.actor===a&&
        operation.kind==='observe'&&operation.mark===selectedObservation.mark&&selectedObservation.current()&&selectedObservation.pin.current(false)?selectedObservation.pin:null;
    }
    if(selectedD2&&!(firstWestObservationInvoking&&operation.kind==='observe')){
      const command=selectedD2Command;
      if(!command||command.session!==s||command.actor!==a||selectedD2NativeCall!==null||
         !command.identity.current(false))return null;
      const action=operation.kind==='accept'&&operation.route==='courier'&&command.kind==='act'?'accept-courier':
        operation.kind==='d2-original-receive'?'post-receive':
        operation.kind==='d2-original-sluice'&&operation.requestId==='d2-own:'+command.ref&&
          operation.revision===1&&operation.terrainRevision===1?'post-open-sluice':null;
      if(action===null||command.action!==action)return null;
      const at=pinOwnD2Action(s,a,action),image=operation.kind==='d2-original-sluice'?
        repair.pinOriginalCourierCommissionImage(a,operation.revision,operation.terrainRevision,operation.requestId):null;
      if(!at||operation.kind==='d2-original-sluice'&&!image)return null;
      const current=(inside:boolean)=>selectedD2Command===command&&selectedD2NativeCall===null&&
        command.identity.current(inside)&&at.current(inside)&&(!image||image(inside))&&at.current(inside);
      return current(false)?Object.freeze({visit:1,position:at.identity.position,sample:null,current}):null;
    }
    if((operation.kind==='d2-original-receive'||operation.kind==='d2-original-sluice'||
        (operation.kind==='accept'&&operation.route==='courier'))&&post?.allowsWork()!==true)return null;
    const active=crew(s);
    if(active?.actorId!==a||!Number.isSafeInteger(active.visit)||active.visit<1)return null;
    const b=bodies.get(a),member=rt.members.get(a),physics=world.physics,grid=world.grid,fluid=world.fluid;
    const p=world.playerPosition(a),state=rt.state,tick=state.meta.tick,frame=world.frame,terrainRevision=live.terrainRevision;
    if(b?.region!==creek||b.visit!==active.visit||physics.bodies.get(a)!==b.body||
       member?.connected!==true||member.userId!==a||!p||p.z!==0||!Number.isFinite(p.x)||!Number.isFinite(p.y)||
       rt.id!==creekRoomId||world.roomId!==creekRoomId||scope.mapVersion!==MAP||
       rt.worldSaveHost!==world||rt.db!==roomDb||roomDb.connection()!==db)return null;
    const x=Math.floor(p.x),y=Math.floor(p.y);
    if(!inside(x,y))return null;
    const generation=rt.pinNativeCreekWitnessActor(roomDb,world,a), nativeRoot=pinOriginalCreekWitnessFile(db);
    const writer=writers.pinCreekWitnessWriter(a,active.visit);
    if(!generation||!nativeRoot||!writer)return null;
    const reading=()=>{
      if(operation.kind!=='observe')return null;
      const g=readCreekBayHydraulicGauges(fluid);
      return operation.mark==='downstream'?[g.homes,g.nursery] as const:[g.inlet,g.split] as const;
    };
    const measure=reading(),sample=measure&&Object.freeze(measure),position=Object.freeze({x:p.x,y:p.y,z:p.z});
    // Only the live observation action at the original dry water-reading sites of the
    // explicit formal room pair. Route desks and every work/post receipt stay unchanged.
    const atSettledObservation=()=>{
      if(formal===null||operation.kind!=='observe')return true;
      const body=b.body;
      return body.id===a&&body.state===BodyState.NORMAL&&world.bodyStateOf(a)===BodyState.NORMAL&&
        body.carriedBy===null&&body.carrying===null&&body.z===0&&body.vz===0&&body.radius===RADIUS_PLAYER&&
        world.terrainCollision===true&&hasCreekPostWorkVitals(world,a)&&
        physics.groundZAt(p.x,p.y)===0&&!physics.isBlockedAt(p.x,p.y,body.radius);
    };
    const atOwnOriginalRackBank=()=>{
      const body=b.body,cell=grid.fieldsAt(x,y),[hx,hy]=D3_BEAVER_SHORE.view;
      return formal!==null&&hasOriginalNodeSqliteAdapter(db)&&
        Math.hypot(p.x-hx-.5,p.y-hy-.5)<=1.2&&cell.elev===Elevation.GROUND&&cell.floor===2&&cell.obj===0&&
        fluid.amountAt(x,y)===0&&body.id===a&&body.state===BodyState.NORMAL&&world.bodyStateOf(a)===BodyState.NORMAL&&
        body.carriedBy===null&&body.carrying===null&&body.z===0&&body.vz===0&&body.radius===RADIUS_PLAYER&&
        hasCreekPostWorkVitals(world,a)&&world.terrainCollision===true&&physics.groundZAt(p.x,p.y)===0&&
        !physics.isBlockedAt(p.x,p.y,body.radius);
    };
    const atOriginalReceipt=()=>x===CREEK_POST_STATIONS.receive.foot[0]&&y===CREEK_POST_STATIONS.receive.foot[1]&&
      hasCreekPostWorkVitals(world,a)&&!!planFormalCreekPostStations(MAP,(tx,ty)=>grid.fieldsAt(tx,ty),
        (tx,ty)=>fluid.amountAt(tx,ty),true);
    const atOriginalReclaim=()=>formal!==null&&hasOriginalNodeSqliteAdapter(db)&&atOriginalReceipt()&&
      b.body.id===a&&b.body.state===BodyState.NORMAL&&world.bodyStateOf(a)===BodyState.NORMAL&&
      b.body.carriedBy===null&&b.body.carrying===null&&b.body.z===0&&b.body.vz===0&&
      b.body.radius===RADIUS_PLAYER&&world.terrainCollision===true&&physics.groundZAt(p.x,p.y)===0&&
      !physics.isBlockedAt(p.x,p.y,b.body.radius)&&!live.minimumSupply&&live.publicRevision===0;
    const atOriginalIntake=()=>x===CREEK_POST_STATIONS.intake.foot[0]&&y===CREEK_POST_STATIONS.intake.foot[1]&&
      !!planFormalCreekPostStations(MAP,(tx,ty)=>grid.fieldsAt(tx,ty),(tx,ty)=>fluid.amountAt(tx,ty),true);
    const originalSluice=operation.kind==='d2-original-sluice'?
      repair.pinOriginalCourierCommissionImage(a,operation.revision,operation.terrainRevision,operation.requestId):null;
    if(operation.kind==='d2-original-sluice'&&!originalSluice)return null;
    if(operation.kind==='d3-original-survey'&&operation.sameFrameRetry===true&&!originalFirstWaterJournalRetry)return null;
    const originalSurvey=operation.kind==='d3-original-survey'?
      (operation.sameFrameRetry===true?shore.pinSameFrameOriginalC1Survey(s,a,operation.token):
        shore.pinOriginalC1Survey(s,a,operation.token)):null;
    if(operation.kind==='d3-original-survey'&&!originalSurvey)return null;
    const originalSpill=operation.kind==='d3-original-spill'?shore.pinOriginalC1FirstFlow(s,a,operation.token,
      operation.revision,operation.terrainRevision):null;
    const originalSpillImage=operation.kind==='d3-original-spill'?repair.pinOriginalEcologyCommissionImage(a,
      operation.revision,operation.terrainRevision,operation.requestId):null;
    if(operation.kind==='d3-original-spill'&&(!originalSpill||!originalSpillImage))return null;
    const current=(inRoot:boolean)=>{
      if(dawnCreekTransactionState(db)!==(inRoot?'active':'idle')||retired||draining||placing||transferring||
         kDrySealInvoking||!canWrite()||windLoop?.blocked()===true||rt.status!==RoomStatus.OPEN||
         rt.state!==state||rt.state.meta.tick!==tick||world.frame!==frame||world.physics!==physics||
         world.grid!==grid||world.fluid!==fluid||live.terrainRevision!==terrainRevision||bodies.get(a)!==b||
         physics.bodies.get(a)!==b.body||rt.members.get(a)!==member||!member.connected||
         rt.worldSaveHost!==world||rt.db!==roomDb||roomDb.connection()!==db||
         !generation()||!nativeRoot(inRoot)||!exactCreekWitnessInstallation()||!writer(inRoot))return false;
      const actual=world.playerPosition(a),latest=reading();
      return !!actual&&actual.x===position.x&&actual.y===position.y&&actual.z===position.z&&
        grid.fieldsAt(x,y).elev===Elevation.GROUND&&!grid.isSolidAt(x,y)&&fluid.amountAt(x,y)===0&&
        atSettledObservation()&&
        (sample===null?latest===null:latest!==null&&latest[0]===sample[0]&&latest[1]===sample[1])&&
        (operation.kind!=='d1-original-fit'||isCreekD1BenchStand(actual,grid,fluid,terrain))&&
        (operation.kind!=='d1-original-install'||(isCreekD1ControlStand(actual,grid,fluid,terrain)&&
          live.minimumSupply&&live.publicRevision===operation.revision&&terrainRevision===operation.terrainRevision))&&
        (operation.kind!=='d2-original-return'||(formal!==null&&hasOriginalNodeSqliteAdapter(db)&&atOriginalIntake()))&&
        (operation.kind!=='d2-original-reclaim'||atOriginalReclaim())&&
        (operation.kind!=='d3-original-return-rack'||atOwnOriginalRackBank())&&
        (operation.kind!=='d2-original-receive'||atOriginalReceipt())&&
        (operation.kind!=='d2-original-sluice'||(atOriginalReceipt()&&originalSluice?.(inRoot)===true))&&
        (operation.kind!=='d3-original-survey'||originalSurvey?.(inRoot)===true)&&
        (operation.kind!=='d3-original-spill'||(originalSpill?.(inRoot)===true&&originalSpillImage?.(inRoot)===true))&&
        generation()&&dawnCreekTransactionState(db)===(inRoot?'active':'idle');
    };
    return current(false)?Object.freeze({visit:active.visit,position,sample,current}):null;
  }
  /** A real Creek writer can issue an internal check of this exact frame.
   * Its returned function has no account, scene, time or authority callbacks. */
  function pinOwnD2Recovery(s:S,pin:CreekD2RecoveryPin,revision:number):((inside:boolean)=>boolean)|null {
    if(dawnCreekTransactionState(db)!=='idle'||!Number.isSafeInteger(revision)||revision<1)return null;
    const seat=crew(s);
    if(seat?.actorId!==pin.actor||seat.visit!==pin.visit)return null;
    const a=pin.actor, b=bodies.get(a), member=rt.members.get(a), physics=world.physics, fluid=world.fluid;
    if(b?.region!==creek||b.visit!==pin.visit||physics.bodies.get(a)!==b.body||
       !member?.connected||member.userId!==a||world.roomId!==creekRoomId||rt.id!==creekRoomId||scope.mapVersion!==MAP)
      return null;
    const state=rt.state, tick=state.meta.tick, frame=world.frame, terrain=live.terrainRevision, grid=world.grid;
    const actual=()=>{
      const p=world.playerPosition(a), pos=pin.position;
      return !retired&&!draining&&!placing&&!transferring&&rt.status===RoomStatus.OPEN&&rt.state===state&&
        rt.state.meta.tick===tick&&world.frame===frame&&world.grid===grid&&world.fluid===fluid&&
        world.physics===physics&&bodies.get(a)===b&&physics.bodies.get(a)===b.body&&
        rt.members.get(a)===member&&member.connected&&p!==null&&p.x===pos.x&&p.y===pos.y&&p.z===pos.z&&
        live.minimumSupply&&live.publicRevision===revision&&live.terrainRevision===terrain;
    };
    const check=(inside:boolean)=>{
      if(dawnCreekTransactionState(db)!==(inside?'active':'idle')||!actual())return false;
      const gauges=readCreekBayHydraulicGauges(fluid), water=CREEK_BAY_GRAYBOX.water;
      return gauges.homes>=330&&gauges.nursery>=330&&gauges.split>=340&&
        fluid.kindAt(...water.split.at)===FluidKind.WATER&&
        water.recipients.slice(0,2).every(r=>fluid.kindAt(...r.at)===FluidKind.WATER);
    };
    return check(false)?check:null;
  }
  /** Separate existing D3 facts only; do not change the stricter D2 water predicate. */
  function pinOwnD3Recovery(s:S,pin:CreekD2RecoveryPin,fact:CreekNativeMaintenanceFact):((inside:boolean)=>boolean)|null {
    const {waterRevision:revision,terrainRevision:terrain}=fact;
    if(fact.kind!=='d3-shore-sign'||fact.actorId!==pin.actor||fact.visit!==pin.visit||fact.roomId!==creekRoomId||
       fact.scope.worldNamespace!==scope.worldNamespace||fact.scope.contentRevision!==scope.contentRevision||
       fact.scope.worldSaveId!==scope.worldSaveId||fact.scope.saveEpoch!==scope.saveEpoch||fact.scope.mapVersion!==MAP)return null;
    if(dawnCreekTransactionState(db)!=='idle'||!Number.isSafeInteger(revision)||revision<1||
       !Number.isSafeInteger(terrain)||terrain<0)return null;
    const seat=crew(s);
    if(seat?.actorId!==pin.actor||seat.visit!==pin.visit)return null;
    const a=pin.actor,b=bodies.get(a),member=rt.members.get(a),physics=world.physics,fluid=world.fluid;
    if(b?.region!==creek||b.visit!==pin.visit||physics.bodies.get(a)!==b.body||
       !member?.connected||member.userId!==a||world.roomId!==creekRoomId||rt.id!==creekRoomId||scope.mapVersion!==MAP)
      return null;
    const state=rt.state,tick=state.meta.tick,frame=world.frame,grid=world.grid;
    const check=(inside:boolean)=>{
      if(dawnCreekTransactionState(db)!==(inside?'active':'idle')||retired||draining||placing||transferring||
         rt.status!==RoomStatus.OPEN||rt.state!==state||rt.state.meta.tick!==tick||world.frame!==frame||
         world.grid!==grid||world.fluid!==fluid||world.physics!==physics||bodies.get(a)!==b||
         physics.bodies.get(a)!==b.body||rt.members.get(a)!==member||!member.connected||
         !live.minimumSupply||live.publicRevision!==revision||live.terrainRevision!==terrain)return false;
      const p=world.playerPosition(a),pos=pin.position;
      if(p===null||p.x!==pos.x||p.y!==pos.y||p.z!==pos.z)return false;
      const g=readCreekBayHydraulicGauges(fluid),water=CREEK_BAY_GRAYBOX.water;
      return g.homes>0&&g.nursery>0&&g.split>0&&fluid.kindAt(...water.split.at)===FluidKind.WATER&&
        water.recipients.slice(0,2).every(r=>fluid.kindAt(...r.at)===FluidKind.WATER);
    };
    return check(false)?check:null;
  }
  function ownsRoute(a:string,route:'repair'|'courier'|'ecology') {
    if(selectedD2){
      const c=selectedD2Command,active=dawnCreekTransactionState(db);
      return route==='courier'&&!!c&&c===selectedD2NativeCall&&c.actor===a&&c.kind==='act'&&c.courierAccepted&&
        active!=='unknown'&&c.identity.current(active==='active');
    }
    const s=authority.currentSessionOf(a);
    if(s===null||crew(s)?.actorId!==a)return false;
    const j=bound!.bridge.creek.readOwn(s);
    return j.status==='own-creek-journal'&&j.route===route&&
      (route!=='courier'||!j.conditions.courierReclaimed);
  }
  let publicWater:ReturnType<typeof bindFormalCreekRepairRoom<S>>['latestMinimumCommission']=()=>null;
  let canBeginCourierCommission:ReturnType<typeof bindFormalCreekRepairRoom<S>>['canBeginCourierCommission']=()=>false;
  const selectedD2PostAuthority=selectedD2&&formal?
    Object.freeze({file:formal.owner,currentWork:currentD2PostWork}):null;
  if(selectedD2PostAuthority!==null&&formal){
    const original=formal;
    actualOriginalD2PostAuthorities.set(selectedD2PostAuthority,Object.freeze({raw:db,world,current:(active:boolean)=>{
      try{
        return selectedD2&&!retired&&originalFilePermitted()&&
          original.owner.d2Edition===ORIGINAL_CREEK_OWN_D2_POST&&isOriginalFormalD2SelectedRaw(db)&&isOriginalFormalD2NativeRaw(db)&&
          isActualOriginalD2ConnectionAuthority(authority,db,original.ingress,original.owner)&&
          originalFormalMiddlewareIsCurrent(original.ingress,db,domain)&&originalFormalClaimIsCurrent(db,original.owner,active)&&
          readOriginalNodeSqliteNativeTransactionActive(db)===active&&dawnCreekTransactionState(db)===(active?'active':'idle')&&
          exactOriginalCreekWitnessTable(db,marker,markerDdl,true,false)&&
          (ownsInstallation('installing')||exactCreekWitnessInstallation())&&
          Object.getPrototypeOf(rt)===RoomRuntime.prototype&&Object.getPrototypeOf(world)===WorldSim.prototype&&
          rt.db===roomDb&&SqliteDb.prototype.connection.call(roomDb)===db&&rt.worldSaveHost===world&&
          rt.id===creekRoomId&&rt.ownerId===ownerId&&world.roomId===creekRoomId&&rt.status!==RoomStatus.CLOSED&&
          world.worldSeed===0x7258&&world.sizeCells===96&&scope.mapVersion===MAP&&
          readOriginalNodeSqliteNativeTransactionActive(db)===active;
      }catch{return false;}
    }}));
  }
  // Capture the actual selected fresh installation permission while the
  // native file is idle. Only its one original synchronous mount may
  // carry that already-authenticated decision into the setup transaction.
  const pristineSelectedD2Installation=()=>ownsInstallation('installing')&&bodies.size===0&&rt.members.size===0&&
    world.playerCount===0&&world.frame===0&&selectedD2Command===null&&selectedD2NativeCall===null;
  let selectedD2PostInstalling=selectedD2PostAuthority!==null&&pristineSelectedD2Installation()&&
    isActualOriginalSelectedD2PostAuthority(selectedD2PostAuthority,db,world,false)&&
    authority.mayInstallFormalPost?.()===true&&pristineSelectedD2Installation()&&
    isActualOriginalSelectedD2PostAuthority(selectedD2PostAuthority,db,world,false);
  if(selectedD2&&!selectedD2PostInstalling)throw Error('No true original fresh selected D2 post installation permission');
  const post=mountFormalCreekPost(db,scope,world,{
    opened:()=>validSave()?{db,scope,world}:null,
    seatOf(s:S){const a=selectedD2Seat(s);return a?{actorId:a.actorId,scope}:null;},
    ownCourierAccepted:a=>ownsRoute(a,'courier'),
    installationApproved:()=>{
      if(!selectedD2)return authority.mayInstallFormalPost?.()===true;
      const active=dawnCreekTransactionState(db),command=selectedD2Command;
      if(active==='unknown'||!isOriginalFormalD2NativeRaw(db))return false;
      if(selectedD2PostInstalling&&selectedD2PostAuthority!==null&&command===null)
        return pristineSelectedD2Installation()&&isActualOriginalSelectedD2PostAuthority(selectedD2PostAuthority,db,world,active==='active');
      if(command!==null&&command===selectedD2NativeCall)
        return command.postApproved&&command.identity.current(active==='active');
      // Fresh native install and pure old status only; no actual post work
      // can use this fallback because its selected lower call is separately pinned.
      return active==='idle'&&authority.mayInstallFormalPost?.()===true;
    },
    ...(selectedD2PostAuthority===null?{}:{selectedD2:selectedD2PostAuthority}),
    latestMinimumCommission:()=>publicWater(),
    canBeginCourierCommission:(s,a)=>canBeginCourierCommission(s,a),
    ...(formal===null?{}:{pinOriginalIntakeReturn(s:S,a:string){
      if(selectedD2){
        const c=selectedD2Command;
        return c?.actionPin&&currentD2PostWork(s,a,'return',false)?c.actionPin.current:null;
      }
      const intake=pinOwnEarlyChapterAction(s,a,Object.freeze({kind:'d2-original-return'}));
      return intake?.current??null;
    },authorizeOriginalSluiceReclaim:selectedD2?()=>false:mayReclaimOwnOriginalCourier}),
  });
  selectedD2PostInstalling=false;
  /** Only the already selected formal original two-room owner uses this
   * live material-work proof. The old participant pockets and original
   * #502 range are retained; do not interpret an obj=0 pocket as cutting
   * a physical tree, or add materials to the ordinary player inventory. */
  function pinOriginalFormalWorkshopTurn(s:S,a:string,needAxe:boolean){
    if(!formal)return null;
    const phase=dawnCreekTransactionState(db);
    if(phase==='unknown'||!originalFilePermitted()){formalHeld=true;return null;}
    if(phase!=='idle'||formal.owner.ownerId!==a)return null;
    const seat=crew(s),b=bodies.get(a),member=rt.members.get(a),
      state=rt.state,worldAt=world,physics=world.physics,grid=world.grid,fluid=world.fluid,p0=world.playerPosition(a),
      tick=state.meta.tick,frame=world.frame,terrainRevision=live.terrainRevision;
    if(seat?.actorId!==a||!Number.isSafeInteger(seat.visit)||seat.visit<1||b?.region!==creek||b.visit!==seat.visit||
      member?.connected!==true||member.userId!==a||member.role!==RoomRole.OWNER||physics.bodies.get(a)!==b.body||
      !p0||![p0.x,p0.y,p0.z].every(Number.isFinite)||p0.z!==0||!inside(Math.floor(p0.x),Math.floor(p0.y))||
      world.roomId!==creekRoomId||rt.id!==creekRoomId||rt.status!==RoomStatus.OPEN||rt.worldSaveHost!==world||
      rt.db!==roomDb||SqliteDb.prototype.connection.call(roomDb)!==db)return null;
    const p=Object.freeze({x:p0.x,y:p0.y,z:p0.z}),body=b.body,x=Math.floor(p.x),y=Math.floor(p.y),
      generation=rt.pinNativeCreekWitnessActor(roomDb,world,a),file=pinOriginalCreekWitnessFile(db),
      writer=writers.pinCreekWitnessWriter(a,seat.visit),selected=formal;
    const ownedAxe=()=>rt.authoritativeItemCount(a,201)>0;
    const usedOwnAxe=needAxe&&ownedAxe(),usedLoan=needAxe&&!usedOwnAxe&&authority.hasActiveAxeLoan(a);
    if(!generation||!file||!writer||needAxe&&!usedOwnAxe&&!usedLoan)return null;
    // No account or authority callback inside the actual material transaction.
    // Only the original genuine room/body/visit/writer and true native root
    // stay pinned, including the tool already checked at idle on a pine draw.
    const local=(active:boolean)=>{
      if(formalHeld||retired||draining||placing||transferring||arrivalUnconfirmed||kDrySealInvoking||!canWrite()||
        windLoop?.blocked()===true||southLoop?.blocked()===true||dawnCreekTransactionState(db)!==(active?'active':'idle')||
        readOriginalNodeSqliteNativeTransactionActive(db)!==active||
        !originalFormalMiddlewareIsCurrent(selected.ingress,db,domain)||!originalFormalClaimIsCurrent(db,selected.owner,active)||
        rt.status!==RoomStatus.OPEN||rt.state!==state||rt.state.meta.tick!==tick||world!==worldAt||world.frame!==frame||
        live.terrainRevision!==terrainRevision||world.grid!==grid||world.fluid!==fluid||world.physics!==physics||
        bodies.get(a)!==b||physics.bodies.get(a)!==body||rt.members.get(a)!==member||!member.connected||
        rt.worldSaveHost!==world||rt.db!==roomDb||SqliteDb.prototype.connection.call(roomDb)!==db||
        !generation()||!file(active)||!exactCreekWitnessInstallation()||!writer(active))return false;
      const q=world.playerPosition(a),tile=grid.fieldsAt(x,y);
      return !!q&&q.x===p.x&&q.y===p.y&&q.z===p.z&&body.x===p.x&&body.y===p.y&&body.z===0&&body.vz===0&&
        body.id===a&&body.state===BodyState.NORMAL&&world.bodyStateOf(a)===BodyState.NORMAL&&body.carriedBy===null&&body.carrying===null&&
        body.radius===RADIUS_PLAYER&&world.terrainCollision===true&&physics.groundZAt(p.x,p.y)===0&&
        !physics.isBlockedAt(p.x,p.y,body.radius)&&hasCreekPostWorkVitals(world,a)&&!world.isPlayerAfk(a)&&
        tile.elev===Elevation.GROUND&&tile.base===BaseFluid.GRASS&&tile.floor===2&&tile.obj===0&&tile.wire===0&&
        fluid.amountAt(x,y)===0&&(!usedOwnAxe||ownedAxe())&&generation()&&
        readOriginalNodeSqliteNativeTransactionActive(db)===active&&dawnCreekTransactionState(db)===(active?'active':'idle');
    };
    const current=(active:boolean)=>{
      if(!local(active))return false;
      if(active)return true;
      const now=crew(s);
      return now?.actorId===a&&now.visit===seat.visit&&(!usedLoan||authority.hasActiveAxeLoan(a))&&local(false);
    };
    return current(false)?Object.freeze({actorId:a,current,holdUnconfirmed(){formalHeld=true;}}):null;
  }
  const mountedWorkshop=bindCreekWorkshopSupply(db,{
    room:()=>validSave()?{domain:supplyScope,world}:null,save:()=>validSave()?supplyScope:null,
    actorOf(s:S){const a=crew(s);return a?{actorId:a.actorId,
      canCutPine:(rt.inventoryOf(a.actorId)?.items[201]??0)>0||authority.hasActiveAxeLoan(a.actorId)}:null;},
    ...(formal===null?{}:{originalFormal:Object.freeze({file:formal.owner,pin:pinOriginalFormalWorkshopTurn})}),
  });
  if(mountedWorkshop.status!=='workshop-bound')throw Error('Cannot bind the placed Creek workshop');
  const workshop=mountedWorkshop;
  const waterAuthority={
    openedSave:()=>validSave()?{connection:db,scope}:null,room:()=>validSave()?live:null,
    seatOf(s:S){const a=selectedD2Seat(s);return a?{actorId:a.actorId,scope,region:creek as typeof creek}:null;},
    mayOperatePublicWater:(a:string)=>!selectedD2&&authority.mayOperatePublicWater(a),
  };
  const shore=bindCreekBeaverShore(db,scope,{...waterAuthority,nativeMaintenanceVisit:maintenanceVisit,
    ...(formal===null?{}:{pinOriginalRackReturn(s:S,a:string){
      return pinOwnEarlyChapterAction(s,a,Object.freeze({kind:'d3-original-return-rack'}))?.current??null;
    }}),
    ...(authorPair?{nativePairHold:(s:S,workId:string)=>pairedOrder?.stageOriginalHold(s,'ecology',workId)??'unknown'}:{}),
    ownEcologyAccepted:a=>ownsRoute(a,'ecology'),
    ownsActiveCarry(a,inside){
      const s=authority.currentSessionOf(a);
      if(!bound||s===null||crew(s)?.actorId!==a)return false;
      const chapter=bound.bridge.creek;
      const valid=inside?chapter.ecologyTransferStillOwned(s):chapter.currentRoute(s)==='ecology';
      return valid&&authority.currentSessionOf(a)===s;
    },
    latestMinimumCommission:()=>publicWater()});
  const selectedD2WaterAuthority=selectedD2&&formal&&selectedD2PostAuthority!==null&&post?
    Object.freeze({ownerId,file:formal.owner,pin:selectedD2WaterPin}):null;
  if(selectedD2WaterAuthority!==null&&selectedD2PostAuthority!==null){
    const selected=selectedD2WaterAuthority,postal=selectedD2PostAuthority;
    actualOriginalD2WaterAuthorities.set(selected,Object.freeze({raw:db,world,waterRoom:live,file:selected.file,
      current:(active:boolean)=>{
        try{
          return selectedD2&&selectedD2PostAuthority===postal&&selectedD2WaterAuthority===selected&&
            isActualOriginalSelectedD2PostAuthority(postal,db,world,active)&&
            (pristineSelectedD2Installation()||exactCreekWitnessInstallation())&&
            live.world===world&&live.scope===scope&&post?.active()===true&&
            isActualOriginalSelectedD2PostAuthority(postal,db,world,active);
        }catch{return false;}
      }}));
  }
  if(selectedD2&&(selectedD2WaterAuthority===null||!isActualOriginalSelectedD2WaterAuthority(
      selectedD2WaterAuthority,db,world,live,selectedD2WaterAuthority.file,false)))
    throw Error('No true selected D2 native water room authority');
  const repair=bindFormalCreekRepairRoom(db,scope,{
    ...waterAuthority,ownRepairAccepted:a=>ownsRoute(a,'repair'),
    ownEcologyWindow:shore.ownSafeWindow,registeredPostFixtures:()=>post?.active()===true,
    ownCourierValveReceipt:(s:S)=>post?.ownValveProof(s)??null,
    mayOperateCourierSluice:(a:string)=>{
      try{
        if(selectedD2){
          const c=selectedD2Command,active=dawnCreekTransactionState(db);
          return !!c&&c===selectedD2NativeCall&&c.actor===a&&c.waterApproved&&active!=='unknown'&&
            selectedD2WaterPin(c.session,a,active==='active')!==null;
        }
        return (authority.mayOperateCourierSluice?.(a)??authority.mayOperatePublicWater(a))===true;
      }catch{return false;}
    },
    ...(selectedD2WaterAuthority===null?{}:{originalD2:selectedD2WaterAuthority}),
  });
  publicWater=repair.latestMinimumCommission;
  canBeginCourierCommission=repair.canBeginCourierCommission;
  const filterWork=bindCreekFilterMaintenance(db,scope,{...waterAuthority,nativeMaintenanceVisit:maintenanceVisit,
    ...(formal===null?{}:{pinOriginalFilterReturn(s:S,a:string){
      const bench=pinOwnEarlyChapterAction(s,a,Object.freeze({kind:'d1-original-fit'}));
      return bench?.current??null;
    }}),
    ...(authorPair?{nativePairHold:(s:S,workId:string)=>pairedOrder?.stageOriginalHold(s,'repair',workId)??'unknown'}:{}),
    ownRepairAccepted:a=>ownsRoute(a,'repair'),latestMinimumCommission:repair.latestMinimumCommission});
  function admit(j:J){
    const a=validSave()?authority.admissionOf(j):null;
    if(!a||!same(a,domain)||!key(a.actorId)||((southOpen!==null||localK!==null)&&a.actorId!==ownerId)||
        !authority.hasOwnCharacter(a.actorId))return null;
    if(formal===null)return a;
    // Even this lower internal installer never trusts a creation claim with
    // a bare actor: the already validated native upgrade proves the same C.
    if(!isOriginalDirectTlsHttp1Socket(j))return null;
    const policy=originalFormalMiddlewarePolicy(formal.ingress),grant=policy?.resolve(j);
    const presence=grant?policy?.presence(grant):null;
    return !!grant&&grant.actorId===a.actorId&&same(grant,domain)&&presence?.state==='live'&&
      presence.connection===j&&isOriginalDirectTlsHttp1Socket(j)&&originalFilePermitted()?a:null;
  }
  function placeOwn(j:J,savedSeat?:TrustedDawnCreekSeat) {
    if(kDrySealHeld||kDrySealInvoking)return deny('orchard-k-dry-seal-readback-required');
    if(millWorkHeld||kCustodyHeld)return deny(kCustodyHeld?'orchard-k-readback-required':'mill-work-readback-required');
    if(arrivalUnconfirmed)return deny('arrival-unconfirmed');
    if(bridge.unconfirmedCrossing()!==null)return deny('crossing-commit-unconfirmed');
    if(dawnCreekTransactionState(db)!=='idle')return deny('arrival-needs-own-transaction');
    const verifiedActor=admit(j)?.actorId;
    if(!verifiedActor)return deny('no-verified-join');
    const actor=verifiedActor;
    const r=bridge.provisionOrRestoreOwn(j,actor,savedSeat);if(r.status==='denied')return r;
    if(savedSeat!==undefined&&dawnCreekTransactionState(db)!=='idle')return deny('arrival-needs-own-transaction');
    const {region,visit,returnPosition:f,mapVersion}=r.active;
    const w=sim(region),room=runtime(region);
    const noOther=()=>nativeAreas().every(r=>r===region||absent(r,actor));
    const linked=bodies.get(actor);
    if(linked) {
      // A repeated request for the same visit must not respawn or move a live player.
      if(linked.region!==region||linked.visit!==visit||!room.members.get(actor)?.connected||
          !writers.current(actor,region,visit)||
          !room.playerState(actor)||w.physics.bodies.get(actor)!==linked.body||!w.vitalsOf(actor)||
          !noOther()||!bridge.matchesArrival(j,actor,region,visit))return deny('previous-body-not-retired');
      if(savedSeat!==undefined&&dawnCreekTransactionState(db)!=='idle')return deny('arrival-needs-own-transaction');
      return Object.freeze({status:'live-member' as const,region,visit});
    }
    // K0 is placed only by the committed native south transaction. There is
    // no new admission or cold-body reconstruction on this destination.
    if(region===kiln)return deny('no-retained-private-k0-body');
    const foot=[Math.floor(f.x),Math.floor(f.y)] as const;
    if(!noOther()||!arrivalClear(region,foot,actor))return deny('arrival-occupied');
    let profileRoom:string|null;
    try {profileRoom=writers.mount(actor,region,visit);}
    catch {return deny('character-writer-unavailable');}
    let placed:DynamicBody|undefined;
    let written=false,confirmed=false,joining=false;
    let sleepingActivityBeforeJoin:number|undefined;
    const firstConnection=region===dawn&&visit===0&&savedSeat===undefined&&profileRoom===null&&
      !first&&!fourth&&authorPair===null&&chapterEdition===null&&southOpen===null&&dawnPrivate===null&&
      authority.originalAdmissionTransportClosed!==undefined;
    const closedFirst:{proof:Readonly<{current:()=>boolean;snapshot:Uint8Array}>|null}={proof:null};
    const awaitingFirstPhysicalClose=()=>formal!==null&&actor===ownerId&&
      authority.originalAdmissionAwaitingPhysicalClose?.(j,actor)===true;
    let waitingPhysicalCallback=false;
    function firstTransportEnded(){
      if(authority.originalAdmissionTransportClosed?.(j,actor)===true){
        waitingPhysicalCallback=false;
        return true;
      }
      waitingPhysicalCallback=awaitingFirstPhysicalClose();
      return waitingPhysicalCallback;
    }
    function retainClosedFirstArrival() {
      const proof=closedFirst.proof;
      if(!firstConnection||proof===null||retired||dawnCreekTransactionState(db)!=='idle'||
          !firstTransportEnded())return false;
      // All authority callbacks run before the final native SQL and body reads.
      // In particular, stand() and the bridge may consult the opened file/owner.
      if(!stand(region,mapVersion,foot,actor)||!bridge.matchesCommittedOriginalDawnArrival(actor,f)||
          !firstTransportEnded())return false;
      const file=pinOriginalCreekWitnessFile(db),store=writers.adapters[region];
      const originalWriter=writers.pinOriginalCommittedFirstDawnWriter(actor);
      const actual=w.physics.bodies.get(actor),member=room.members.get(actor);
      const current=()=>{
        if(file?.(false)!==true||retired||runtime(region)!==room||sim(region)!==w||room.db!==store||
            store.connection()!==db||room.id!==roomId||w.roomId!==roomId||room.status!==RoomStatus.OPEN||
            !exactCreekWitnessInstallation()||originalWriter?.()!==true||!proof.current()||
            member?.connected!==true||member.userId!==actor||room.members.get(actor)!==member||
            actual===undefined||actual!==placed||actual.id!==actor||w.physics.bodies.get(actor)!==actual||
            actual.radius!==RADIUS_PLAYER||actual.x!==f.x||actual.y!==f.y||actual.z!==0||!w.vitalsOf(actor)||
            bodies.has(actor)||!noOther()||!padFree(region,foot,actual))return false;
        const cell=w.grid.fieldsAt(...foot);
        return cell.elev===Elevation.GROUND&&cell.floor===2&&cell.obj===0&&!w.grid.isSolidAt(...foot)&&
          w.fluid.amountAt(...foot)===0&&file(false);
      };
      if(!current())return false;
      const table=db.get("PRAGMA main.table_list('room_players')",[]);
      if(table?.schema!=='main'||table.name!=='room_players'||table.type!=='table'||
          db.get("SELECT 1 FROM main.sqlite_schema WHERE type='trigger' AND tbl_name COLLATE NOCASE='room_players' LIMIT 1",[])!==undefined)
        return false;
      const rows=db.all('SELECT room_id,user_id,role,snapshot_blob FROM main.room_players WHERE room_id=? AND user_id=? LIMIT 2',
        [room.id,actor]),row=rows[0];
      const matches=(v:unknown)=>v instanceof Uint8Array&&v.length===proof.snapshot.length&&
        v.every((n,i)=>n===proof.snapshot[i]);
      if(rows.length!==1||!row||row.room_id!==room.id||row.user_id!==actor||row.role!==member?.role||
          !matches(row.snapshot_blob)||!matches(loadReconnectSnapshot(store,room.id,actor)))return false;
      const cold=observePlayerLedger(store,actor),hot=room.exportPlayerLedgers().get(actor);
      return (cold.kind==='canonical-empty'||cold.kind==='canonical-positive')&&!!cold.ledger&&!!hot&&
        cold.ledger.total===hot.total&&cold.ledger.counts.size===hot.counts.size&&
        [...hot.counts].every(([id,n])=>cold.ledger?.counts.get(id)===n)&&current();
    }
    const originalOrchardRowStillSleeping=(state:'active'|'idle')=>{
      if(region!==orchard||runtime(region)!==room||sim(region)!==w||
         dawnCreekTransactionState(db)!==state||!openedSave()||!ownsInstallation('ready')||
         !writers.current(actor,region,visit)||room.hasAnyOnlineConnection()||!noOther()||!absent(region,actor))return false;
      const row=writers.adapters[region].get('rooms',{id:room.id});
      return row?.id===room.id&&row.owner_id===ownerId&&row.status===RoomStatus.SLEEPING&&
        dawnCreekTransactionState(db)===state;
    };
    const landing:TrustedVisitLanding={
      actorId:actor,x:f.x,y:f.y,profileRoom,
      holdUncertainGrant(){retired=arrivalUnconfirmed=true;},
      check(phase){
        const expected=joining||phase==='saving'||phase==='written'?'active':'idle';
        if(dawnCreekTransactionState(db)!==expected||!writers.current(actor,region,visit)||
            !bridge.matchesArrival(j,actor,region,visit)||
            !stand(region,mapVersion,foot,actor)||bodies.has(actor)||!noOther()||
            dawnCreekTransactionState(db)!==expected)return false;
        if(phase==='saving'&&profileRoom===null&&!writers.pristine(actor))return false;
        if(phase==='empty')return arrivalClear(region,foot,actor);
        const own=w.physics.bodies.get(actor);
        if(!own||own.id!==actor||own.radius!==RADIUS_PLAYER||own.x!==f.x||own.y!==f.y||own.z!==0||
            !w.vitalsOf(actor)||(placed&&own!==placed)||!padFree(region,foot,own))return false;
        placed=own;
        if(phase==='written')written=true;
        return true;
      },
    };
    try {
      // The visit/writer already exist. Grant, bag and first snapshot must
      // survive or roll back together. TrustedVisitLanding rechecks this
      // admission inside the write, including the visit and the actual foot.
      let ready=false;
      try {
        if(dawnCreekTransactionState(db)!=='idle')return deny('arrival-needs-own-transaction');
        joining=true;
        db.transaction(()=>{
          if(region===orchard&&room.status===RoomStatus.SLEEPING){
            if(!originalOrchardRowStillSleeping('active')||room.status!==RoomStatus.SLEEPING)
              throw Error('Unconfirmed original Orchard sleep');
            const activity=room.lastActivityMs;
            if(!Number.isFinite(activity))throw Error('Unknown original Orchard activity');
            sleepingActivityBeforeJoin=activity;
          }
          const result=room.join({userId:actor},landing);
          if(!result.ok||result.resumed||!result.snapshot?.length||!written||!placed||
              !landing.check('placed')||!room.members.get(actor)?.connected)
            throw Error('First visit transaction did not establish a fresh member');
          if(firstConnection){
            const current=room.pinOriginalDetachedLowlandsActor(writers.adapters[region],w,actor);
            const {grid,fluid,physics,frame}=w,state=room.state,tick=state.meta.tick;
            if(current)closedFirst.proof=Object.freeze({snapshot:result.snapshot.slice(),
              current:()=>current()&&w.grid===grid&&w.fluid===fluid&&w.physics===physics&&w.frame===frame&&
                room.state===state&&state.meta.tick===tick});
          }
          ready=true;
        });
      } catch {
        if(ready||written||!absent(region,actor)||dawnCreekTransactionState(db)!=='idle')
          retired=arrivalUnconfirmed=true;
        else if(sleepingActivityBeforeJoin!==undefined&&room.status!==RoomStatus.SLEEPING){
          // The outer callback did not become commit-ready and never proved
          // a written landing. An idle handle alone would not prove either.
          let restored=false;
          try{
            if(room.status===RoomStatus.OPEN&&originalOrchardRowStillSleeping('idle')&&room.status===RoomStatus.OPEN){
              // The failed fresh join woke this instance before its root ended.
              // Restore the same original room's sleep and activity stamp, not
              // its world clock or the diagnostic attempt counters. No SQL write.
              room.status=RoomStatus.SLEEPING;
              room.touch(sleepingActivityBeforeJoin);
              restored=true;
            }
          }catch{/* The room's actual sleep was not confirmed. */}
          if(!restored)retired=arrivalUnconfirmed=true;
        }
        return deny(arrivalUnconfirmed?'arrival-unconfirmed':region===dawn?'dawn-not-ready':region===creek?'creek-not-ready':'orchard-not-ready');
      } finally {joining=false;}
      if(!ready||!written||!placed)return deny('arrival-unconfirmed');
      if(!landing.check('placed')||w.physics.bodies.get(actor)!==placed||!room.members.get(actor)?.connected){
        // The actual SQL call returned and the original stored body is known,
        // but the original accepted C cannot carry a handle. Destruction may
        // precede its genuine physical close callback. Retain only this known
        // original first formation; never describe that C as already observed.
        if(!retainClosedFirstArrival())return deny('arrival-unconfirmed');
        bodies.set(actor,{visit,region,body:placed});
        confirmed=true;
        const result=Object.freeze({status:'committed-unbound-member' as const,region,visit});
        if(waitingPhysicalCallback)
          originalFirstDawnAwaitingClose.set(result,Object.freeze({admission:j,actor}));
        return result;
      }
      bodies.set(actor,{visit,region,body:placed});
      confirmed=true;
      return Object.freeze({status:'live-member' as const,region,visit});
    } finally {
      if(!confirmed&&!written)writers.unmount(actor);
      // The engine may have committed before the caller saw an error. Do not
      // advance either room, resave or issue a replacement admission on a guess.
      if(written&&!confirmed){
        arrivalUnconfirmed=true;
        // Invalidate local read-only consumers as well as the SQL-backed gates.
        // Keep the visit and native state intact for reconciliation.
        retired=true;
      }
    }
  }
  // No body or identity comes from a crossing packet. The source is the
  // only published actor until both the visit AND the new native join commit.
  type Passage={
    actor:string;region:Area;visit:number;to:Area;request:string;
    sourceBody:DynamicBody;westSourceCurrent?:()=>boolean;westHistoryBeforeTransfer?:()=>boolean;
    westD2MailCurrent?:(inside:boolean)=>boolean;release?:()=>boolean;restore?:()=>boolean;
    wasSleeping?:boolean;discard?:()=>boolean;targetBody?:DynamicBody;targetReady?:(committedRead?:boolean)=>boolean;
  };
  let pending:Passage|null=null;
  function atSource(p:Passage) {
    const {region,actor,visit}=p, live=bodies.get(actor), w=sim(region);
    const pad=approach(region,p.to)?.source,pos=w.playerPosition(actor);
    if(!pad||!nativeAreas().every(r=>r===region||r===p.to||absent(r,actor)))return false;
    const v=w.vitalsOf(actor);
    return live?.region===region&&live.visit===visit&&live.body===p.sourceBody&&
      w.physics.bodies.get(actor)===p.sourceBody&&!!v&&!v.downed&&Number.isFinite(v.hp)&&v.hp>0&&
      runtime(region).members.get(actor)?.connected===true&&!!pos&&pos.z===0&&
      Math.floor(pos.x)===pad.crossing[0]&&Math.floor(pos.y)===pad.crossing[1]&&
      stand(region,pad.version,pad.crossing,actor);
  }
  function atFreshSource(p:Passage){
    return atSource(p)&&(p.westSourceCurrent===undefined||p.westSourceCurrent());
  }
  function pinFreshWestFoot(p:Passage){
    const {actor,region,sourceBody:b}=p;
    if(region!==dawn&&region!==creek)return null;
    const w=sim(region),room=runtime(region),{grid,fluid,physics}=w,state=room.state,
      member=room.members.get(actor),frame=w.frame,tick=state.meta.tick,x=b.x,y=b.y;
    if(!member?.connected||member.userId!==actor)return null;
    const current=()=>sim(region)===w&&runtime(region)===room&&room.state===state&&state.meta.tick===tick&&
      room.members.get(actor)===member&&member.connected&&w.grid===grid&&w.fluid===fluid&&w.physics===physics&&
      w.frame===frame&&b.x===x&&b.y===y&&settledWestFoot(region,actor,b);
    return current()?current:null;
  }
  function reserveTarget(actor:string,to:Area,visit:number) {
    const p=transferring?.passage;
    if(!p||p.actor!==actor||p.to!==to||p.visit+1!==visit||!releaseSource||
       !transferring?.stillCurrent?.()||!atFreshSource(p))throw Error('Changed crossing source');
    const pair=approach(p.region,to);
    if(!pair||!areas.includes(to))throw Error('Missing target approach');
    const pad=pair.target;
    const foot=pad.crossing,north=to===orchard||p.region===orchard;
    const returningFromOrchard=p.region===orchard&&to===creek;
    if(!arrivalClear(to,foot,actor))throw Error('Destination occupied');
    const writer=writers.reserve(actor,p.region,p.visit,to);
    p.restore=writer.restore;
    const w=sim(to), room=runtime(to), store=writers.adapters[to];
    const x=foot[0]+.5,y=foot[1]+.5;
    let placed:DynamicBody|undefined, written=false, checkedSouth=false;
    const physical=(committedRead=false)=>{
      const b=w.physics.bodies.get(actor);
      if(!b||b.id!==actor||b.radius!==RADIUS_PLAYER||b.x!==x||b.y!==y||b.z!==0||
          !w.vitalsOf(actor)||(placed&&b!==placed)||!padFree(to,foot,b)||
          !stand(to,pad.version,foot,actor))return false;
      if(p.westSourceCurrent!==undefined&&!committedRead&&
          ((to!==dawn&&to!==creek)||!settledWestFoot(to,actor,b)))return false;
      if(north){
        // Only the same passage's pre-commit physical proof can be retained.
        // Once its exact receipt commits, a third party's grant may change.
        const returnCheck=returningFromOrchard?
          (committedRead?(checkedSouth?'checked-shoulder':false):'current'):false;
        const crossedBank=checkedBanks(actor,returnCheck);
        if(!crossedBank)return false;
        if(!committedRead){
          if(crossedBank==='south'&&dawnCreekTransactionState(db)!=='active')return false;
          checkedSouth=crossedBank==='south';
        }
      }
      placed=b;
      return true;
    };
    const landing:TrustedVisitLanding={
      actorId:actor,x,y,profileRoom:writer.profileRoom,
      holdUncertainGrant(){retired=arrivalUnconfirmed=true;},
      check(phase){
        if(dawnCreekTransactionState(db)!=='active'||!transferring?.stillCurrent?.()||
            !atFreshSource(p)||!writers.current(actor,to,visit)||!stand(to,pad.version,foot,actor)||
            (north&&!banksClear(actor,returningFromOrchard)))return false;
        if(phase==='empty')return arrivalClear(to,foot,actor);
        if(!physical())return false;
        if(phase==='written')written=true;
        return true;
      },
    };
    // join writes into a savepoint of the crossing transaction. No admission,
    // snapshot, room token or capability escapes from this provisional member.
    p.wasSleeping=room.status===RoomStatus.SLEEPING;
    const joined=room.join({userId:actor},landing);
    if(!joined.ok)throw Error('Target join rejected');
    p.discard=room.prepareVisitRemoval(store,actor,'cancel-reservation');
    const snapshot=joined.snapshot;
    if(joined.resumed||!snapshot?.length)throw Error('Missing first target snapshot');
    const member=room.members.get(actor);
    p.targetReady=(committedRead=false)=>{
      const blob=store.get('room_players',{room_id:room.id,user_id:actor})?.snapshot_blob;
      const ps=room.playerState(actor);
      return !!member?.connected&&room.members.get(actor)===member&&
        ps?.x===x&&ps.y===y&&ps.z===0&&physical(committedRead)&&writers.current(actor,to,visit)&&
        blob instanceof Uint8Array&&blob.length===snapshot.length&&
        blob.every((byte,i)=>byte===snapshot[i]);
    };
    if(!written||!placed||!landing.check('placed')||!p.targetReady())
      throw Error('Unconfirmed destination foot');
    p.targetBody=placed;
    writers.verify(actor,to,visit);
    if(p.westSourceCurrent!==undefined&&(!atFreshSource(p)||!p.targetReady()))
      throw Error('Changed first WEST physical handoff');
  }
  function settlePassage(p:Passage,stillRevoked?:()=>boolean) {
    const {actor,region,visit,to,request}=p;
    const result=bridge.reconcileCrossing(actor,region,visit,request,committed=>{
      if(!openedSave()||!atSource(p)||!authority.hasOwnCharacter(actor)||(stillRevoked&&!stillRevoked()))return false;
      if(committed) {
        if(!p.targetBody||!p.targetReady?.(true)||(stillRevoked&&!stillRevoked())||
           !p.release?.()||!absent(region,actor))return false;
        bodies.set(actor,{region:to,visit:visit+1,body:p.targetBody});
      } else {
        // The readback proved both the source visit and absence of the next
        // crossing. Only now may we discard the private target and restore the
        // old write guard. Never call the ordinary save-on-leave path here.
        // Resume after completed one-shot cleanup on a subsequent read failure.
        if(p.restore){
          if(!p.restore())return false;
          delete p.restore;
        }
        if(!writers.current(actor,region,visit))return false;
        if(p.discard){
          if(!p.discard())return false;
          delete p.discard;
        }
        if(!absent(to,actor))return false;
        if(p.wasSleeping){
          // SQLite has rolled the provisional wake back. Restore only memory.
          const target=runtime(to);
          if(target.status===RoomStatus.CLOSED||
              writers.adapters[to].get('rooms',{id:target.id})?.status!==RoomStatus.SLEEPING)return false;
          target.status=RoomStatus.SLEEPING;
        }
      }
      return true;
    });
    pending=result.status==='crossing-commit-unconfirmed'?p:null;
    return result;
  }
  function transfer(actor:string,region:Area,visit:number,to:Area) {
    const live=bodies.get(actor),vitals=sim(region).vitalsOf(actor);
    if(!transferring||transferring.actor!==actor||transferring.region!==region||
        transferring.visit!==visit||transferring.to!==to||releaseSource||!live||live.visit!==visit||live.region!==region||
        sim(region).physics.bodies.get(actor)!==live.body||!vitals||vitals.downed||
        !Number.isFinite(vitals.hp)||vitals.hp<=0||
        !writers.current(actor,region,visit)||dawnCreekTransactionState(db)!=='active')
      throw Error('Missing character at handoff');
    const westPassage=transferring.passage;
    if(westPassage?.westSourceCurrent!==undefined&&(!atFreshSource(westPassage)||!westPassage.westHistoryBeforeTransfer?.()))throw Error('Unsettled first WEST source');
    if(westPassage?.westD2MailCurrent!==undefined&&!westPassage.westD2MailCurrent(true))
      throw Error('Unconfirmed original D2 postal custody before WEST transfer');
    releaseSource=runtime(region).checkpointVisit(writers.adapters[region],actor);
    if(region!==to) {
      const p=transferring.passage;
      if(!p||!transferring.stillCurrent?.()||!atFreshSource(p)||
          (p.westSourceCurrent!==undefined&&!p.westHistoryBeforeTransfer?.())||
          (p.westD2MailCurrent!==undefined&&!p.westD2MailCurrent(true)))throw Error('Lost source before transfer');
      p.release=releaseSource;
    }
    writers.move(actor,region,visit,to);
  }
  function release(actor:string,region:Area) {
    try {
      if(!releaseSource?.()||!absent(region,actor))throw Error('Source was not removed');
      writers.unmount(actor);
      bodies.delete(actor);
      return true;
    } catch {
      retired=arrivalUnconfirmed=true;
      return false;
    }
  }
  // A permanent revocation can authorize cleanup of a committed local
  // projection. It never constitutes an admission, input or new action.
  function revokedWriter(actor:string,region:Area,visit:number){
    if(placing||transferring||draining||windLoop?.blocked()||southLoop?.blocked()||!openedSave()||!ownsInstallation('ready')||
       !authority.hasOwnCharacter(actor)||bridge.unconfirmedCrossing()!==null)return false;
    const b=bodies.get(actor);
    return b?.region===region&&b.visit===visit&&sim(region).physics.bodies.get(actor)===b.body&&
      runtime(region).members.get(actor)?.connected===true&&writers.current(actor,region,visit)&&
      authority.currentSessionOf(actor)===null&&authority.detachedVisit?.(actor,region,visit)==='revoked';
  }
  function saveVisit(actor:string,region:Area,visit:number,authorized:()=>boolean,remove:boolean,
      detachedMode?:'grace'|'revoked',originalDeparture?:Readonly<{capture(active:boolean):boolean}>) {
    if(placing||transferring||windLoop?.blocked()||southLoop?.blocked()||!validSave()||
        (region===windpass&&(!openedFirst()||!liveWindKnown()))||(region===kiln&&!liveSouthKnown())||
        dawnCreekTransactionState(db)!=='idle')return false;
    const b=bodies.get(actor);
    if(!b||b.region!==region||b.visit!==visit)return false;
    const room=runtime(region),w=sim(region),store=writers.adapters[region];
    const prior=detachedMode!==undefined&&region!==windpass?w.vitalsOf(actor):null;
    // Only a real zero-HP downed native character is exempt from the moving
    // handoff's living-player gate, and only to save this same detached visit.
    const downed=prior?.downed===true;
    const pinned=downed?room.pinOriginalDetachedLowlandsActor(store,w,actor):null;
    const body=b.body,pose=downed?Object.freeze({x:body.x,y:body.y,z:body.z}):null;
    if(downed&&(prior===null||prior.hp!==0||!Number.isFinite(prior.maxHp)||prior.maxHp<=0||
      pinned===null||pose===null||![pose.x,pose.y,pose.z].every(Number.isFinite)||
      !Number.isSafeInteger(visit)||visit<0||remove!==(detachedMode==='revoked')))return false;
    const frame=w.frame,state=room.state,tick=state.meta.tick;
    const stillDowned=()=>{
      const v=w.vitalsOf(actor);
      return pinned?.()===true&&prior!==null&&pose!==null&&v?.downed===true&&v.hp===0&&v.maxHp===prior.maxHp&&
        body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&
        runtime(region)===room&&sim(region)===w&&room.db===store&&store.connection()===db&&
        room.state===state&&state.meta.tick===tick&&w.frame===frame;
    };
    const downedSaved=()=>{
      if(pose===null)return false;
      const row=db.get('SELECT id,hp,pos_x,pos_y,pos_z FROM main.users WHERE id=?',[actor]);
      return row?.id===actor&&row.hp===0&&row.pos_x===pose.x&&row.pos_y===pose.y&&row.pos_z===pose.z;
    };
    const current=()=>bodies.get(actor)===b&&sim(region).physics.bodies.get(actor)===b.body&&
      runtime(region).members.get(actor)?.connected===true&&writers.current(actor,region,visit)&&
      authorized()&&(!downed||stillDowned());
    transferring={actor,region,visit,to:region};
    let ready=false;
    try {
      if(!current()||!runtime(region).saveWorldNow('leave')||dawnCreekTransactionState(db)!=='idle')return false;
      db.transaction(()=>{
        if(!current())throw Error('Changed departure seat');
        if(downed){
          if(releaseSource||dawnCreekTransactionState(db)!=='active'||!stillDowned())throw Error('Changed downed original visit');
          releaseSource=room.checkpointVisit(store,actor);
          writers.move(actor,region,visit,region);
        }else transfer(actor,region,visit,region);
        writers.verify(actor,region,visit);
        if(!current()||dawnCreekTransactionState(db)!=='active'||
            (downed&&!downedSaved())||(originalDeparture&&!originalDeparture.capture(true)))
          throw Error('Lost departure proof');
        ready=true;
      });
      if(!ready||dawnCreekTransactionState(db)!=='idle')throw Error('Unknown departure commit');
      // Rebinding invalidates the pending cleanup, never the new seat. The
      // checkpoint is still the same writer's committed character state.
      if(!current())return false;
      if(downed&&!downedSaved())
        throw Error('Unknown downed original checkpoint');
      if(originalDeparture&&!originalDeparture.capture(false))
        throw Error('Unknown original departure checkpoint');
      return !remove||release(actor,region);
    } catch {
      if(ready||dawnCreekTransactionState(db)!=='idle')retired=arrivalUnconfirmed=true;
      return false;
    } finally {
      releaseSource=undefined;
      transferring=null;
    }
  }
  function provesVacantOriginalFormalPair() {
    const owner=formal?.owner;
    if(!owner||formalHeld||retired||draining||placing||transferring||pending||arrivalUnconfirmed||bodies.size!==0||
        areas.length!==2||closing[dawn]!=='unsaved'||closing[creek]!=='unsaved')return false;
    try{
      const file=pinOriginalCreekWitnessFile(db),versionAt=db.get('PRAGMA main.data_version',[])?.data_version;
      const root=()=>file?.(false)===true&&dawnCreekTransactionState(db)==='idle'&&
        originalFormalClaimIsCurrent(db,owner,false)&&exactCreekWitnessInstallation()&&!formalHeld&&
        !retired&&!draining&&!placing&&!transferring&&!pending&&!arrivalUnconfirmed&&bodies.size===0&&
        db.get('PRAGMA main.data_version',[])?.data_version===versionAt;
      if(typeof versionAt!=='number'||!Number.isSafeInteger(versionAt)||!root())return false;
      const rows=db.all('SELECT id,owner_id,status FROM main.rooms LIMIT 3',[]);
      if(rows.length!==2)return false;
      for(const region of [dawn,creek] as const){
        const room=runtime(region),world=sim(region),store=writers.adapters[region],status=room.status;
        if((status!==RoomStatus.OPEN&&status!==RoomStatus.SLEEPING)||
            SqliteDb.prototype.connection.call(store)!==db||
            !rows.some(r=>r.id===room.id&&r.owner_id===ownerId&&r.status===status)||
            !room.confirmsOriginalFormalVacantRoom(store,world,ownerId,status))return false;
      }
      return root()&&([dawn,creek] as const).every(region=>{
        const r=runtime(region),status=r.status;
        return (status===RoomStatus.OPEN||status===RoomStatus.SLEEPING)&&
          r.confirmsOriginalFormalVacantRoom(writers.adapters[region],sim(region),ownerId,status);
      });
    }catch{return false;}
  }
  function closeVacant() {
    const selectedAreas=nativeAreas();
    const report=()=>Object.freeze({dawn:closing[dawn],creek:closing[creek],
      orchard:high?closing[orchard]:null,...(first?{windpass:activeWind?closing[windpass]:null}:{}),
      ...(southOpen?{kilnSouth:activeSouth?closing[kiln]:null}:{}),
      complete:selectedAreas.every(r=>closing[r]==='closed')});
    if(selectedD2Blocked()||retired||placing||transferring||kDrySealInvoking||windLoop?.blocked()||southLoop?.blocked()||bodies.size||!validSave()||
        selectedAreas.some(r=>runtime(r).members.size>0)||dawnCreekTransactionState(db)!=='idle')return report();
    draining=placing=true;
    try {
      for(const region of selectedAreas){
        const room=runtime(region);
        try {
          if(closing[region]==='closed'||!validSave()||dawnCreekTransactionState(db)!=='idle'||
              (region===windpass&&(!openedFirst()||!liveWindKnown()))||(region===kiln&&!liveSouthKnown()))continue;
          if(region===dawn&&dawnResidents&&!dawnResidentsSaved){
            if(!dawnResidents.finish())continue;
            dawnResidentsSaved=true;
          }
          if(region===orchard&&residents&&!residentsSaved){
            if(!residents.finish())continue;
            residentsSaved=true;
          }
          if(closing[region]==='unsaved'){
            if(!room.saveWorldNow('dispose')||dawnCreekTransactionState(db)!=='idle')continue;
            const r=room.lastSaveReport;
            if(!r||r.memRow!==1||r.systemsRow!==1||r.hpSkipped||r.ledgerDropped||r.systemsDropped)continue;
            closing[region]='saved';
          }
          if(validSave()&&room.closeSavedEmptyVisit(writers.adapters[region])&&
              dawnCreekTransactionState(db)==='idle')closing[region]='closed';
        } catch { /* Keep this room's phase for the next scheduler call. */ }
      }
      if(report().complete){
        retired=true;
        regions.retire();bound!.close();
      }
      return report();
    } finally {placing=false;}
  }
  function mayReclaimOwnOriginalCourier(s:S,a:string,seq:number):boolean {
    const current=crew(s);
    if(!post||current?.actorId!==a||authority.currentSessionOf(a)!==s||
       authority.courierRecoveryStatus?.(s,Object.freeze({...current}),seq)!=='revoked-no-pending-work')return false;
    // A read failure or missing permission is not affirmative revocation.
    const allowed=authority.mayOperateCourierSluice
      ?authority.mayOperateCourierSluice(a):authority.mayOperatePublicWater(a);
    return allowed===false&&!workshop.authority.hasHeldHandoff(a)&&repair.canReclaimBeforeFirstWater()&&
      authority.currentSessionOf(a)===s&&crew(s)?.visit===current.visit;
  }
  const buildDawnAndCreek=(construction?:Readonly<{ticket:OriginalFormalRoomConstruction;creek:RoomRuntime}>)=>assembleFormalDawnAndCreekOpening(options,{
    opened:()=>validSave()?{db,scope:domain,roomId}:null,
    ...(orchardRoomId===undefined&&chosen===null&&authorPair===null&&southOpen===null&&dawnPrivate===null&&
        options.recoverCreekRouteIndex===undefined&&hasOriginalNodeSqliteAdapter(db)&&!explicitMemoryCreekChapter()?{
      pinOriginalBucketWriter(a:string,visit:number){
        if(visit!==0||!bound)return null;
        const own=bound.bridge.pinOriginalPublishedVisit(a,dawn,visit,version[dawn]);
        const writer=writers.pinOriginalPublishedWriter(a,dawn,visit);
        return own&&writer?()=>own()&&writer():null;
      },
      ...(formal?.westFirst===true?{pinOriginalWestReadWriter(actor:string,visit:0|2){
        if(!bound||!firstWestScope(actor)||(visit!==0&&visit!==2)||dawnCreekTransactionState(db)!=='idle')return null;
        const history=firstWestHistory(actor,dawn,visit),own=bound.bridge.pinOriginalPublishedVisit(actor,dawn,visit,version[dawn]),
          writer=writers.pinOriginalPublishedWriter(actor,dawn,visit),room=runtime(dawn),w=sim(dawn),store=writers.adapters[dawn],
          native=room.pinOriginalDetachedLowlandsActor(store,w,actor),local=bodies.get(actor),
          file=pinOriginalCreekWitnessFile(db),dataVersion=db.get('PRAGMA main.data_version',[])?.data_version;
        if(!history||!own||!writer||!native||!file||typeof dataVersion!=='number'||!Number.isSafeInteger(dataVersion)||
            !local||local.region!==dawn||local.visit!==visit)return null;
        const current=()=>{
          try{
            return dawnCreekTransactionState(db)==='idle'&&firstWestScope(actor)&&!retired&&!arrivalUnconfirmed&&!placing&&!transferring&&!draining&&
              db.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&
              db.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&file(false)&&exactCreekWitnessInstallation()&&
              runtime(dawn)===room&&sim(dawn)===w&&SqliteDb.prototype.connection.call(store)===db&&
              bodies.get(actor)===local&&w.physics.bodies.get(actor)===local.body&&history()&&own()&&writer()&&native()&&
              file(false)&&db.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&dawnCreekTransactionState(db)==='idle';
          }catch{return false;}
        };
        return current()?current:null;
      }}:{}),
    }:{}),
    bench:{
      approved:(s,actor,visit,product)=>!benchPaused&&authority.mayCraftDawn?.(s,actor,visit,product)===true,
      pause:value=>{benchPaused=value;},
      revoked:(actor,visit)=>benchPaused&&revokedWriter(actor,dawn,visit),
      current(s,actor,visit){
        if(placing||transferring||windLoop?.blocked()||southLoop?.blocked()||!openedSave()||!authority.hasOwnCharacter(actor))return false;
        const a=authority.seatOf(s),b=bodies.get(actor);
        return !!a&&same(a,domain)&&a.actorId===actor&&a.visit===visit&&a.region===dawn&&
          b?.region===dawn&&b.visit===visit&&sim(dawn).physics.bodies.get(actor)===b.body&&
          runtime(dawn).members.get(actor)?.connected===true&&authority.currentSessionOf(actor)===s&&
          writers.current(actor,dawn,visit);
      },
    },
    admissionOf(j:J){const a=admit(j);return a?{...a,region:dawn,mapVersion:version[dawn]}:null;},
    seatOf:verifiedSeat,
  },{
    openedSave:()=>validSave()?{connection:db,domain}:null,
    actionPaused:()=>benchPaused||wheatPaused||millWorkHeld||kCustodyHeld||kDrySealHeld||
      (windLoop?.blocked()===true&&!ownWindpassChapterProof)||(southLoop?.blocked()===true&&!ownSouthChapterProof),
    characterWrites:{begin:writers.begin,transfer,verify:reserveTarget},
    ...(first?{firstWindpassLoop:{revision:first.revision,installation}}:{}),
    ...(southOpen?{firstKilnSouthLoop:{revision:southOpen.selection.revision,installation}}:{}),
    ...(chapterScope!==null?{ownsOrchardChapterOrigin:orchardChapterRead}:{}),
    roomContent(r){
      if(!validSave())return null;
      const read=()=>validSave()?{...domain,regionKey:r,mapVersion:version[r]}:null;
      return {readRoomDomain:read,readOpenedSaveDomain:read};
    },
    admissionOf:admit,seatOf:verifiedSeat,hasOwnCharacter:a=>authority.hasOwnCharacter(a),
    authoritativeBody(a){
      const b=bodies.get(a);if(!validSave()||!b||!runtime(b.region).members.get(a)?.connected)return null;
      if(sim(b.region).physics.bodies.get(a)!==b.body||!writers.current(a,b.region,b.visit))return null;
      const p=sim(b.region).playerPosition(a);
      return p?{position:p,mapVersion:version[b.region],region:b.region,visit:b.visit}:null;
    },
    canStand:stand,
    ...(high?{orchardBanksClear:(a:string,returningFromOrchard?:boolean)=>
      banksClear(a,returningFromOrchard)&&!post?.holdsMail(a)&&
      !workshop.authority.hasHeldHandoff(a)}:{}),
    creek:{
      routeIndex:options.recoverCreekRouteIndex===true?'recover':'fresh',
      ...(authorPair?{nativePair:{roomId:creekRoomId,workRoute:(s:S,role:'repair'|'ecology',workId:string)=>
        pairedOrder?.ownWorkRoute(s,role,workId,'active')??'unknown'}}:{}),
      safeCellAt:(x,y)=>inside(x,y)?{elev:world.grid.fieldsAt(x,y).elev,walkable:!world.grid.isSolidAt(x,y)}:null,
      fluid:()=>validSave()?world.fluid:null,
      ownCommittedWork:(a,r,k)=>r==='courier'?repair.ownCommittedWork(a,r,k)??post?.ownCommittedWork(a,k)??null:
        repair.ownCommittedWork(a,r,k)??(r==='ecology'?(k==='prepare'?shore.ownPreparation(a):shore.ownMaintenance(a)):filterWork.ownEvidence(a,k)),
      latestMinimumCommission:repair.latestMinimumCommission,
      pinOwnMinimumWitness,
      ...(originalStandaloneJournalRead?{pinOwnStandaloneJournalRead}:{}),
      ...(selectedD2?{pinOwnD2Selected}:{}),
      ...(originalFirstWaterJournalRetry?{pinOwnD1JournalRetry:pinOwnFirstWaterJournalRetry}:{}),
      ...(originalFirstWaterJournalRetry&&post!==null?{pinOwnD2JournalRetry:pinOwnFirstWaterJournalRetry}:{}),
      ...(originalFirstWaterJournalRetry?{pinOwnD3JournalRetry(s:S,a:string,token:string,revision:number,terrainRevision:number){
        const identity=pinOwnFirstWaterJournalRetry(s,a);
        if(!identity)return null;
        const history=shore.pinOriginalC1HistoricalFirstFlow(s,a,token,revision,terrainRevision);
        if(!history)return null;
        const current=(inside:boolean)=>identity.current(inside)&&history(inside)&&identity.current(inside);
        return current(false)?Object.freeze({visit:identity.visit,current}):null;
      }}:{}),
      ...(!explicitMemoryCreekChapter()?{pinOwnEarlyChapterAction,ownNativeSwitchAccess}:{}),
      pinOwnD2Recovery,
      pinOwnD3Recovery,
      ownD3C1Stamp:(s:S)=>shore.pinOwnD3C1Maintenance(s),
      routeChangeIsClear:(a,_from,to)=>routeChangeIsClear(a,to),
      ...(formal===null?{}:{pinOwnOriginalCourierReclaim(s:S,a:string,seq:number):CreekOriginalCourierReclaimPin|null{
        const activePost=post;
        const body=pinOwnEarlyChapterAction(s,a,Object.freeze({kind:'d2-original-reclaim'}));
        if(!activePost||!body||!body.current(false))return null;
        return Object.freeze({visit:body.visit,current:body.current,
          moveReceivedToReturnOnly:(lastPurePreimage:()=>boolean)=>
            activePost.reclaimOriginalAtSluice(s,a,seq,()=>body.current(true),lastPurePreimage)});
      }}),
      reclaimReceivedMail:(s:S,a:string,seq:number)=>mayReclaimOwnOriginalCourier(s,a,seq)&&post?.reclaimAtSluice(s,a,seq)===true,
      partyFor:a=>authority.partyFor(a),partyCompletion:e=>authority.partyCompletion(e),
    },
  },writers.adapters[dawn],construction);
  bound=formal===null?buildDawnAndCreek():buildOriginalFormalRoomPair(db,formal.owner,formal.ingress,
    formalReservation,rt,ticket=>buildDawnAndCreek({ticket,creek:rt}));
  if(high){
    for(const region of areas){
      const room=runtime(region),mapVersion=version[region];
      if(!regions.register(region,mapVersion,room.id,{
        // The original room may be asleep after the other bank was occupied
        // for a minute. Native join wakes it. Only a closed room is terminal.
        current:()=>room.status!==RoomStatus.CLOSED&&runtime(region)===room&&openedSave()
          ?{db,room:{...domain,region,mapVersion,roomId:room.id}}:null,
        services:{fixedChapter:()=>region===orchard?[]:[region],
          ...(region===orchard&&chapterScope!==null?{fixedMilestones:()=>orchardChapter?.registered()??[]}:{}),
          gameplay:()=>region!==orchard?['region-crossing']:orchardFields?
            ['high-bank-return','first-wheat','hand-harvest','terrace-readings',...(orchardMills?['mill-brake-trial']:[]),
             ...(orchardResidents?['nearby-residents']:[]),...(orchardShifts?['orchard-day-shifts']:[]),
             ...(orchardGrainReservation?['orchard-j-first-grain-reservation']:[]),
             ...(orchardFirstMill?['orchard-private-first-mill-work']:[]),
             ...(orchardFirstK?['orchard-private-k-custody']:[]),
             ...(orchardFirstKDrySeal?['orchard-private-k-dry-seal']:[])]:['high-bank-return']},
      }))throw Error('Unregistered Lowlands room');
    }
  }
  const bridge=bound.bridge, opening=bound.opening;
  /** Only a trusted host may bind this synchronous read port. Capture the
   * materialization as well as the visit: rejoining the same saved visit
   * must not resurrect a card from the departed body. Only explicit reads
   * consult authority and durable water data. */
  function waterworks(session:S) {
    try {
      if(db.isTransactionActive?.()!==false)return null;
      const seat=crew(session);
      if(!seat)return null;
      const {actorId,visit}=seat,body=bodies.get(actorId);
      const nativeBody=world.physics.bodies.get(actorId);
      if(!body||!nativeBody||body.region!==creek||body.visit!==visit||authority.currentSessionOf(actorId)!==session)return null;
      let closed=false;
      // Rendering can only retire a snapshot. This local guard cannot authorize
      // a new one. In particular it must not replay the visit journal per frame.
      function present(){
        try{
          if(!closed&&!retired&&(!authority.displayBound||authority.displayBound(session)===true)&&
            bridge.unconfirmedCrossing()===null&&!windLoop?.blocked()&&bodies.get(actorId)===body&&
            world.physics.bodies.get(actorId)===nativeBody&&rt.members.get(actorId)?.connected===true&&
            repair.atWaterworks(actorId))return true;
        }catch{/* Never keep the last picture on an unreadable body. */}
        closed=true;
        return false;
      }
      function current(){
        if(!present()||db.isTransactionActive?.()!==false)return false;
        const now=crew(session);
        return now?.actorId===actorId&&now.visit===visit&&authority.currentSessionOf(actorId)===session&&
          validSave()&&present();
      }
      return Object.freeze({
        present,
        read(){
          try{
            if(current()){
              const sample=repair.readWaterworks(session,actorId);
              if(sample&&current())return Object.freeze({profile:'r2-creek-waterworks@1' as const,visit,...sample});
            }
          }catch{/* A failed seat check must also revoke this reader. */}
          closed=true;
          return null;
        },
        close(){closed=true;},
      });
    }catch{return null;}
  }
  const observations:OrchardObservationHost<S>|null=high&&orchardFields?{
    db,world:high.world,installation,room:high.room.id,
    ...(chapterScope!==null?{ownChapterRead:orchardChapterRead,
      pinLateGateSurvey(s:S,a:TrustedDawnCreekSeat){
        const native=high.room.pinOriginalDetachedLowlandsActor(writers.adapters[orchard],high.world,a.actorId);
        if(!native)return null;
        const pin=orchardChapter?.pinLateGateSurvey(s,a);
        return pin&&native()?Object.freeze({...pin,still:(p:'idle'|'active')=>pin.still(p)&&native()}):null;
      }}:{}),
    current(s){
      if(placing||transferring||!ownsInstallation('ready'))return null;
      const a=seat(s);
      return a?.region===orchard&&high.room.status===RoomStatus.OPEN?a:null;
    },
    clearFoot:(actor,foot)=>stand(orchard,ORCHARD_MAP,foot,actor)&&
      padFree(orchard,foot,high.world.physics.bodies.get(actor)),
  }:null;
  let readOrchardSaveHold:(()=>boolean|undefined)|undefined;
  let readCreekSaveHold:(()=>boolean|undefined)|undefined;
  const residents=observations&&orchardResidents?mountOrchardResidents(observations,writers.adapters[orchard],
    {...domain,regionKey:orchard,mapVersion:ORCHARD_MAP,roomId:observations.room},orchardResidents,
    options.clock.nowMs(),phase=>openedSave()&&ownsInstallation(phase)&&
      (phase==='installing'||(canWrite()&&readOrchardSaveHold?.()===false&&
        (!orchardShifts||regions.accepts(orchard,ORCHARD_MAP)))),!!orchardShifts):null;
  let residentsSaved=!residents;
  const terraces=observations?bindOrchardTerraces(observations):null;
  let production:ReturnType<typeof bindNativeOrchardMillProduct<S>>|null=null;
  let custody:ReturnType<typeof bindOriginalOrchardK<S>>|null=null;
  let drySeal:ReturnType<typeof bindOriginalKDrySeal<S>>|null=null;
  const wheat=high&&orchardFields?bindOrchardFirstWheat<S>({
    store:writers.adapters[orchard],domain,installation,room:high.room,world:high.world,
    ...(chapterScope!==null?{ownsStoryJRoot:orchardChapterRead}:{}),
    ...(orchardFirstMill?{ownsNativeMillRoot:(s:S,root:object,side:'west'|'east')=>
      production?.ownsDispatchRoot(root,s,side)===true||custody?.ownsReadRoot(s,root)===true}:{}),
    pause:value=>{wheatPaused=value;},
    revoked:(actor,visit)=>wheatPaused&&revokedWriter(actor,orchard,visit),
    ...(orchardGrainReservation&&observations&&residents?{grainReservation:{
      atJ(s:S,a:Readonly<{actorId:string;visit:number}>){
        const w=high.world,physics=w.physics,body=physics.bodies.get(a.actorId),v=w.vitalsOf(a.actorId);
        const grounded=pinOrchardFoot(w,a.actorId,ORCHARD_NODES.farm);
        if(!grounded)return false;
        const live=observations.current(s),[x,y]=ORCHARD_NODES.farm;
        if(live?.actorId!==a.actorId||live.visit!==a.visit||readOrchardSaveHold?.()!==false||
           !body||body.id!==a.actorId||body.radius!==RADIUS_PLAYER||body.z!==0||
           Math.floor(body.x)!==x||Math.floor(body.y)!==y||!v||v.downed||!Number.isFinite(v.hp)||v.hp<=0||
           !observations.clearFoot(a.actorId,ORCHARD_NODES.farm)||physics.isBlockedAt(body.x,body.y,body.radius))
          return false;
        for(const other of physics.bodies.values()){
          if(other===body)continue;
          if(![other.x,other.y,other.z,other.radius].every(Number.isFinite)||other.radius<=0||
             (Math.abs(other.z-body.z)<=Math.max(other.radius,body.radius)&&
              Math.hypot(other.x-body.x,other.y-body.y)<other.radius+body.radius))return false;
        }
        return w.physics===physics&&physics.bodies.get(a.actorId)===body&&grounded();
      },
      keeper:(s:S,root:object)=>residents.farmInOwnedRoot(s,root),
    }}:{}),
    seat(s,recovery){
      if(placing||transferring||recovery!==wheatPaused||!openedSave()||!ownsInstallation('ready'))return null;
      const a=recovery?verifiedSeat(s):seat(s);
      return a?.region===orchard&&authority.hasOwnCharacter(a.actorId)&&
        high.room.members.get(a.actorId)?.connected===true?a:null;
    },
    atPlot(actor,plot=3){
      const {world:w}=high,p=w.playerPosition(actor),v=w.vitalsOf(actor),body=w.physics.bodies.get(actor);
      const target=plot===3?FIRST_WHEAT:ORCHARD_PLOTS[plot-1];
      if(!target)return false;
      const [fx,fy]=target.foot,grounded=pinOrchardFoot(w,actor,target.foot);
      if(!grounded||!body||!p||p.z!==0||Math.floor(p.x)!==fx||Math.floor(p.y)!==fy||
         !v||v.downed||!Number.isFinite(v.hp)||v.hp<=0||!padFree(orchard,target.foot,body)||
         !padFree(orchard,target.soil,body)||!stand(orchard,ORCHARD_MAP,target.foot,actor))return false;
      // Keep the original high road from gate G through the bend to ledger J.
      for(let x=4;x<=18;x++)if(!stand(orchard,ORCHARD_MAP,[x,16],actor))return false;
      for(let y=10;y<16;y++)if(!stand(orchard,ORCHARD_MAP,[18,y],actor))return false;
      return w.grid.objIdAt(18,9)===516&&grounded();
    },
  }):null;
  if(orchardFirstMill&&high&&observations&&residents&&wheat){
    production=bindNativeOrchardMillProduct<S>({
      db:writers.adapters[orchard],room:high.room,installation,
      current(s,recovery){
        if(!recovery)return readOrchardSaveHold?.()===false?observations.current(s):null;
        if(!millWorkHeld||placing||transferring||!openedSave()||!ownsInstallation('ready')||
           readOrchardSaveHold?.()!==false)return null;
        const a=verifiedSeat(s);
        return a?.region===orchard&&authority.hasOwnCharacter(a.actorId)&&
          high.room.members.get(a.actorId)?.connected===true?a:null;
      },
      detached:(actor,visit)=>millWorkHeld&&revokedWriter(actor,orchard,visit),
      currentJ(s,root,request,side){
        const j=wheat.readJForNativeMill(s,root,request,side);
        if(!j||chapterScope===null)return j;
        return orchardChapter?.allowsOriginalPayment(s,j)===true?j:null;
      },
      ...(orchardFirstK?{ownsKReadRoot:(s:S,root:object)=>custody?.ownsReadRoot(s,root)===true}:{}),
      ...(localK===null?{}:{localKChapter:{
        currentJ:(s:S,root:object,request:string)=>wheat.readJForNativeMill(s,root,request,'west'),
        ownsCompleted:(s:S,root:object,j:OrchardChapterJ,pair:OrchardChapterMills)=>
          orchardChapter?.ownsLocalKCompletion(s,root,j,pair)===true,
      }}),
      ...(chapterScope!==null?{
        ownsChapterReadRoot:(s:S,root:OrchardChapterRoot,a?:Readonly<{actorId:string;visit:number}>)=>orchardChapterRead(s,root,4,a),
        ownsChapterLoadRoot:(s:S,root:OrchardChapterRoot,a:Readonly<{actorId:string;visit:number}>)=>orchardChapterRead(s,root,3,a),
        chapterJ:(s:S,root:OrchardChapterRoot,request:string)=>wheat.readJForChapter(s,root,4,request),
      }:{}),
      currentScale(s,root,side){
        const duty=residents.millInOwnedRoot(s,side,root);
        if(!duty||duty.personId!=='r2-orchard-laojiang'||duty.revision!==1)return null;
        const [x,y]=(side==='west'?ORCHARD_SITES.westScale:ORCHARD_SITES.eastScale).at;
        return {frame:duty.frame,roleRevision:1,keeper:'r2-orchard-laojiang',x,y};
      },
      hold:value=>{millWorkHeld=value;},
    });
  }
  if(orchardFirstMill&&!production)throw Error('Original mill production authority unavailable');
  type PersonalKOperation='custody'|'seal';
  let personalKCall:Readonly<{s:S;operation:PersonalKOperation;actorId:string;visit:number;current():boolean}>|null=null;
  function personalKCallCurrent(s:S,operation:PersonalKOperation,a:Readonly<{actorId:string;visit:number}>){
    const p=personalKCall;
    return localK===null||(p!==null&&p.s===s&&p.operation===operation&&p.actorId===a.actorId&&p.visit===a.visit&&p.current());
  }
  /** Only the selected internal owner controls can enter the native K and seal
   * actions together with this live session/visit/body. The original writers
   * still stage, commit and confirm independently in their original roots. */
  function runPersonalLocalK<T>(s:S,operation:PersonalKOperation,work:()=>T):T|ReturnType<typeof deny>{
    const unavailable=()=>deny('orchard-personal-local-k-unavailable');
    if(localK===null||!high||!chapterPin||!chapterEditionReserved)return unavailable();
    const {room,world:w}=high,adapter=writers.adapters[orchard],file=chapterPin;
    return runKDrySeal<T|ReturnType<typeof deny>>(()=>{
      try{
        if(placing||transferring||draining||retired||arrivalUnconfirmed||!openedSave()||
           dawnCreekTransactionState(db)!=='idle'||readOrchardSaveHold?.()!==false)return unavailable();
        const a=verifiedSeat(s);
        if(!a||a.actorId!==ownerId||a.region!==orchard||!Number.isSafeInteger(a.visit)||a.visit<2||
           !authority.hasOwnCharacter(a.actorId))return unavailable();
        const {actorId,visit}=a,live=bodies.get(actorId),frame=w.frame,tick=room.state.meta.tick;
        const native=room.pinOriginalDetachedLowlandsActor(adapter,w,actorId);
        const published=bridge.pinOriginalPublishedVisit(actorId,orchard,visit,ORCHARD_MAP);
        const writer=writers.pinOriginalPublishedWriter(actorId,orchard,visit);
        if(!native||!published||!writer||!live)return unavailable();
        const current=()=>{
          const phase=dawnCreekTransactionState(db);
          return phase!=='unknown'&&kDrySealInvoking&&!placing&&!transferring&&!draining&&!retired&&!arrivalUnconfirmed&&
            chapterEditionReserved&&readOrchardSaveHold?.()===false&&file.current(phase==='active')&&
            ownsChapterEdition()&&ownsInstallation('ready')&&runtime(orchard)===room&&sim(orchard)===w&&
            room.id===orchardRoomId&&w.roomId===orchardRoomId&&room.db===adapter&&room.worldSaveHost===w&&
            SqliteDb.prototype.connection.call(adapter)===db&&room.members.size===1&&w.playerCount===1&&native()&&
            bodies.get(actorId)===live&&live.visit===visit&&live.region===orchard&&
            w.physics.bodies.get(actorId)===live.body&&w.frame===frame&&room.state.meta.tick===tick&&
            (phase==='active'||(published()&&writer()))&&readOriginalNodeSqliteNativeTransactionActive(db)===(phase==='active');
        };
        if(!current())return unavailable();
        personalKCall=Object.freeze({s,operation,actorId,visit,current});
        return work();
      }catch{return unavailable();}
      finally{personalKCall=null;}
    },unavailable);
  }
  function packingSeat(s:S,recovery:boolean){
    if(!high||!observations||readOrchardSaveHold?.()!==false)return null;
    if(!recovery){
      const live=observations.current(s),a=verifiedSeat(s);
      if(!live||a?.region!==orchard||live.actorId!==a.actorId||live.visit!==a.visit||
         authority.maySealOriginalOrchardK?.(s,Object.freeze({...a}))!==true)return null;
      const now=observations.current(s);
      return now?.actorId===a.actorId&&now.visit===a.visit&&personalKCallCurrent(s,'seal',now)?now:null;
    }
    if(!kDrySealHeld||placing||transferring||draining||!openedSave()||!ownsInstallation('ready'))return null;
    const a=verifiedSeat(s);
    return a?.region===orchard&&authority.hasOwnCharacter(a.actorId)&&
      high.room.members.get(a.actorId)?.connected===true&&personalKCallCurrent(s,'seal',a)?a:null;
  }
  if(orchardFirstK&&production&&high&&observations&&residents){
    const paid=production;
    custody=bindOriginalOrchardK<S>({
      db:writers.adapters[orchard],room:high.room,installation,
      current(s,recovery){
        if(!recovery){
          const a=readOrchardSaveHold?.()===false?observations.current(s):null;
          return a&&personalKCallCurrent(s,'custody',a)?a:null;
        }
        if(!kCustodyHeld||placing||transferring||!openedSave()||!ownsInstallation('ready')||
           readOrchardSaveHold?.()!==false)return null;
        const a=verifiedSeat(s);
        return a?.region===orchard&&authority.hasOwnCharacter(a.actorId)&&
          high.room.members.get(a.actorId)?.connected===true&&personalKCallCurrent(s,'custody',a)?a:null;
      },
      detached:(actor,visit)=>kCustodyHeld&&revokedWriter(actor,orchard,visit),
      currentFerry(s,root){
        const live=observations.current(s),w=high.world,worldFrame=w.frame,physics=w.physics;
        if(!live||readOrchardSaveHold?.()!==false)return null;
        const {actorId,visit}=live,p=physics.bodies.get(actorId),v=w.vitalsOf(actorId),
          foot=ORCHARD_NODES.ferry,[x,y]=foot;
        if(!p||p.id!==actorId||p.radius!==RADIUS_PLAYER||p.z!==0||
           !Number.isFinite(p.x)||!Number.isFinite(p.y)||Math.floor(p.x)!==x||Math.floor(p.y)!==y||
           !v||v.downed||!Number.isFinite(v.hp)||v.hp<=0||!observations.clearFoot(actorId,foot)||
           physics.isBlockedAt(p.x,p.y,p.radius))return null;
        const body=p,px=p.x,py=p.y;
        // For the joined edition, K still means this exact original dry
        // terrain/FLV foot and #516 board, not an extra scale or a boat site.
        const grid=w.grid,field=w.fluid,localFoot=localK===null?null:pinOrchardFoot(w,actorId,foot);
        const localGround=()=>{
          if(localK===null)return true;
          const c=grid.fieldsAt(x,y),i=field.index(x,y);
          return localFoot?.()===true&&w.grid===grid&&w.fluid===field&&
            c.elev===Elevation.GROUND&&c.base===BaseFluid.GRASS&&c.floor===2&&c.obj===0&&c.wire===0&&
            !grid.isSolidAt(x,y)&&field.elev[i]===c.elev&&field.base[i]===c.base&&field.solid[i]===0&&field.amount[i]===0&&
            grid.objIdAt(...ORCHARD_SITES.ferryLedger.at)===ORCHARD_SITES.ferryLedger.obj;
        };
        // A just-accepted original jump writes raw vz before z changes.
        const settled=()=>w.physics===physics&&physics.bodies.get(actorId)===body&&
          body.state===BodyState.NORMAL&&w.bodyStateOf(actorId)===BodyState.NORMAL&&body.carriedBy===null&&
          body.x===px&&body.y===py&&Math.floor(px)===x&&Math.floor(py)===y&&body.z===0&&body.vz===0&&
          physics.groundZAt(px,py)===0&&!physics.isBlockedAt(px,py,body.radius);
        if(!settled()||!localGround())return null;
        for(const other of physics.bodies.values()){
          if(other===p)continue;
          if(![other.x,other.y,other.z,other.radius].every(Number.isFinite)||other.radius<=0||
             (Math.abs(other.z-p.z)<=Math.max(other.radius,p.radius)&&
              Math.hypot(other.x-p.x,other.y-p.y)<other.radius+p.radius))return null;
        }
        const witness=residents.ferryInOwnedRoot(s,root),current=observations.current(s);
        if(!witness||witness.personId!=='r2-orchard-ferryman'||witness.revision!==1||
           witness.frame!==worldFrame||current?.actorId!==actorId||current.visit!==visit||w.frame!==worldFrame||
           w.physics!==physics||physics.bodies.get(actorId)!==p||p.x!==px||p.y!==py||p.z!==0||p.radius!==RADIUS_PLAYER||!settled()||
           !localGround()||!personalKCallCurrent(s,'custody',live))
          return null;
        return {frame:worldFrame,personId:'r2-orchard-ferryman',revision:1};
      },
      paidMills:(s,root,j)=>paid.readForOwnedK(s,root,j),
      hold:value=>{kCustodyHeld=value;},
      ...(orchardFirstKDrySeal?{packing:{
        ownsRoot:(s:S,root:object,request:string,phase:'active'|'recovery')=>
          drySeal?.ownsRoot(s,root as OriginalKDryRoot,request,phase)===true,
        ownsHistoryRoot:(s:S,root:object,request:string)=>drySeal?.ownsHistoryRoot(s,root,request)===true,
        current:packingSeat,
        ownsDetachedRoot:(actor:string,visit:number,root:object,request:string)=>
          drySeal?.ownsDetachedRoot(actor,visit,root,request)===true,
      }}:{}),
    });
  }
  if(orchardFirstK&&!custody)throw Error('Original K custody authority unavailable');
  if(orchardFirstKDrySeal&&custody&&high&&observations&&residents){
    const originalK=custody;
    drySeal=bindOriginalKDrySeal<S>({
      db:writers.adapters[orchard],room:high.room,world:high.world,
      scope:Object.freeze({...domain,roomId:high.room.id,installation}),
      opened:phase=>openedSave()&&ownsInstallation(phase==='fresh-install'?'installing':'ready')&&
        (phase==='fresh-install'||readOrchardSaveHold?.()===false),
      current:packingSeat,
      originalLocal:(s,root,request,phase)=>originalK.readForOwnedPacking(s,root,request,phase),
      originalLocalDetached:(actor,visit,root,request)=>originalK.readForDetachedPacking(actor,visit,root,request),
      ownHistory:{
        original:(s,root,k)=>originalK.readForOwnPackingHistory(s,root,k),
        writer:(actor,visit)=>writers.pinOriginalPublishedWriter(actor,orchard,visit),
      },
      detached:(actor,visit)=>revokedWriter(actor,orchard,visit),
      ferryman:(s,root)=>residents.ferryInOwnedRoot(s,root),
      holdWriters:()=>{kDrySealHeld=true;},
      writersPaused:()=>kDrySealHeld,
      releaseOriginalHeld(root,done){
        if(!kDrySealInvoking||!kDrySealHeld||drySeal?.readyToRelease(root)!==true||
           dawnCreekTransactionState(db)!=='idle'||!ownsInstallation('ready'))return false;
        // Native release is one synchronous final primitive. Do not invoke
        // authority/grant/visit/scheduler code after this flag has changed.
        done();
        kDrySealHeld=false;
        return kDrySealHeld===false;
      },
    },orchardFirstKDrySeal);
  }
  if(orchardFirstKDrySeal&&!drySeal)throw Error('Original K dry-seal authority unavailable');
  function personalLocalKActions(){
    const k=custody!.actions,seal=drySeal!.actions;
    return Object.freeze({
      handoff:(s:S,j:unknown,request:unknown)=>runPersonalLocalK(s,'custody',()=>k.handoff(s,j,request)),
      readOwnCustody:(s:S,request:unknown)=>runPersonalLocalK(s,'custody',()=>k.readOwn(s,request)),
      reconcileCustody:(s:S,request:unknown)=>runPersonalLocalK(s,'custody',()=>k.reconcile(s,request)),
      sealAtK:(s:S,requestK:unknown,request:unknown)=>runPersonalLocalK(s,'seal',()=>seal.sealAtK(s,requestK,request)),
      readOwnDrySeal:(s:S,requestK:unknown)=>runPersonalLocalK(s,'seal',()=>seal.readOwn(s,requestK)),
      reconcileDrySeal:(s:S,request:unknown)=>runPersonalLocalK(s,'seal',()=>seal.reconcile(s,request)),
      readOwnStageChain:(s:S,knownRefs?:unknown)=>readOwnOrchardLocalStageChain(s,knownRefs),
    });
  }
  const mills=observations&&terraces&&orchardMills?bindOrchardMills({
    ...observations,
    current(s){
      const a=observations.current(s);
      return readOrchardSaveHold?.()===false?a:null;
    },
  },terraces.actions.read,value=>{millWaterHeld=value;},production?.raceAuthority,
    chapterScope!==null?terraces.readForChapter:undefined):null;
  if(!validSave()||dawnCreekTransactionState(db)!=='idle')throw Error('Lost Lowlands installation');
  db.transaction(()=>{
    wheat?.install();
    terraces?.install();
    mills?.install();
    production?.install();
    custody?.install();
    drySeal?.installInOwnerRoot();
    if(dawnCreekTransactionState(db)!=='active'||!ownsInstallation('installing')||
       rooms.some(id=>id!==null&&db.get('SELECT owner_id FROM rooms WHERE id=?',[id])?.owner_id!==ownerId)||
       db.run(`UPDATE ${marker} SET phase='ready' WHERE slot=1 AND installation=? AND phase='installing'`,
          [installation]).changes!==1||!ownsInstallation('ready'))throw Error('Incomplete Lowlands rooms');
  });
  if(dawnCreekTransactionState(db)!=='idle'||!ownsInstallation('ready')||!validSave())
    throw Error('Lowlands rooms not confirmed');
  if(dawnPrivate){
    if(!ownDawnMarker||!dawnMarkerCurrent()||!protectFreshWorlds||!dawnPrivate.current('idle'))
      throw Error('Missing genuine ready private Dawn room');
    const adapter=writers.adapters[dawn], nativeRoom=opening.runtime, nativeWorld=opening.world;
    const residents=mountDawnNativeResidents({
      db,room:nativeRoom,world:nativeWorld,adapter,installation,nowMs:options.clock.nowMs(),
      scope:Object.freeze({...domain,regionKey:dawn,mapVersion:DAWN_TOWN_VERSION,roomId}),
      roster:dawnPrivate.roster,
      current(active){
        const phase=active?'active':'idle';
        return ownDawnMarker&&dawnPrivate.current(phase)&&validSave()&&ownsInstallation('ready')&&
          runtime(dawn)===nativeRoom&&sim(dawn)===nativeWorld&&writers.adapters[dawn]===adapter&&
          dawnPrivate.current(phase);
      },
      mayFinish:()=>draining&&placing&&closing[dawn]==='unsaved'&&bodies.size===0&&nativeRoom.members.size===0&&nativeWorld.physics.bodies.size===0,
    });
    adapter.bindPrivateDawnResidentWriter({held:residents.held,hold:residents.hold});
    dawnResidents=residents;
  }
  if(authorPair){
    const chapter=bridge.creek.nativePairedChapter;
    if(!chapter)throw Error('Missing original C1 pair root');
    if(!authorPairReserved||!knownAuthorPairColdFormat()||!protectFreshWorlds||!ownsInstallation('ready'))
      throw Error('Need the original ready Creek pair installation');
    const openedPair=(phase:'idle'|'active')=>{
      try{
        return authorPair.current(phase)&&validSave()&&ownsInstallation('ready')&&
          rt.status===RoomStatus.OPEN&&rt.db===writers.adapters[creek]&&rt.worldSaveHost===world&&
          writers.adapters[creek].connection()===db&&world.roomId===creekRoomId&&authorPair.current(phase)?db:null;
      }catch{return null;}
    };
    const source:NativeCreekPairSource<S>=Object.freeze({
      scope:Object.freeze({...scope,roomId:creekRoomId}),
      opened:openedPair,
      own(s:S,phase:'idle'|'active'){
        if(openedPair(phase)===null)return null;
        const here=crew(s);if(!here)return null;
        const personal=maintenanceVisit.ownVisit(s,here.actorId,phase);
        return personal&&personal.visit===here.visit?{actorId:here.actorId,visit:here.visit}:null;
      },
      currentSession:(actor:string)=>authority.currentSessionOf(actor),
      minimum(phase:'idle'|'active'){
        if(openedPair(phase)===null)return null;
        const water=repair.latestMinimumCommission(),gauge=readCreekBayHydraulicGauges(world.fluid);
        if(!water||water.applied!==true||water.action!=='minimum-supply-applied'||
           water.scope.worldSaveId!==scope.worldSaveId||water.scope.saveEpoch!==scope.saveEpoch||
           water.scope.mapVersion!==scope.mapVersion||water.revision!==live.publicRevision||
           water.homesSupplied!==true||water.nurserySupplied!==true||water.nestProtected!==true||
           gauge.homes<=0||gauge.nursery<=0||gauge.split<=0||
           world.fluid.kindAt(48,43)!==FluidKind.WATER||world.fluid.kindAt(61,48)!==FluidKind.WATER||
           world.fluid.kindAt(57,40)!==FluidKind.WATER||openedPair(phase)===null)return null;
        return [water.eventId,water.revision,live.terrainRevision] as const;
      },
      pristine(s:S,role:'repair'|'ecology',phase:'idle'|'active'){
        if(phase!=='active'||openedPair(phase)===null)return false;
        const own=crew(s),minimum=repair.latestMinimumCommission();
        if(!own||!minimum||minimum.actorId===own.actorId||repair.ownCommittedWork(own.actorId,role,'work')!==null)
          return false;
        return role==='repair'?filterWork.nativePairPristine(s):shore.nativePairPristine(s);
      },
      originalWork(s:S,role:'repair'|'ecology',phase:'idle'|'active'){
        return openedPair(phase)===null?null:role==='repair'?filterWork.nativeOwnMaintenance(s,phase):shore.nativeOwnMaintenance(s,phase);
      },
    });
    pairedOrder=installNativeCreekPairedOrder(db,source,chapter);
  }
  if(protectFreshWorlds)for(const region of areas){
    const observe=sim(region).bindR2SmallWaterRoot(writers.adapters[region],()=>{
      if(!validSave()||!ownsInstallation('ready'))return undefined;
      const state=dawnCreekTransactionState(db);
      return state==='unknown'?undefined:state==='active';
    });
    if(region===orchard)readOrchardSaveHold=observe;
    if(region===creek&&first)readCreekSaveHold=observe;
  }
  // Only an already saved source on a new inward passage may supply this
  // proof. Do not turn the target's write hold into a general room gate.
  function orchardEntryHold(p:Passage) {
    const observe=readOrchardSaveHold,target=high;
    if(!observe||!target||p.region!==creek||p.to!==orchard)return undefined;
    const adapter=writers.adapters[orchard];
    const sameTarget=()=>readOrchardSaveHold===observe&&target.world===sim(orchard)&&target.room===runtime(orchard)&&
      target.room.id===orchardRoomId&&target.room.status!==RoomStatus.CLOSED&&
      writers.adapters[orchard]===adapter&&adapter.connection()===db;
    // The covering small-world source save already checked this exact marker
    // on the same idle native connection. Do not query a target before the
    // bridge has validated the original personal departure.
    const before=observe();
    const heldAtIdle=before===true&&dawnCreekTransactionState(db)==='idle'&&sameTarget();
    return (): 'not-held'|'held'|'unavailable' => {
      const now=observe();
      if(before===false&&now===false)return 'not-held';
      if(!heldAtIdle||now!==true)return 'unavailable';
      try {
        const source=bodies.get(p.actor);
        return transferring?.passage===p&&releaseSource===undefined&&
          source?.region===creek&&source.visit===p.visit&&source.body===p.sourceBody&&
          world.physics.bodies.get(p.actor)===p.sourceBody&&rt.members.get(p.actor)?.connected===true&&
          dawnCreekTransactionState(db)==='active'&&sameTarget()&&ownsInstallation('ready')&&
          observe()===true&&dawnCreekTransactionState(db)==='active'?'held':'unavailable';
      } catch {return 'unavailable';}
    };
  }
  wheat?.mount();
  const shifts=orchardShifts&&residents?residents.startShifts(orchardGrainReservation?
    root=>wheat?.ownsActiveJRoot(root)===true:undefined,production?.ownsAttendanceRoot,
    drySeal?(root=>custody?.ownsAttendanceRoot(root)===true||drySeal?.ownsAttendanceRoot(root)===true):
      custody?.ownsAttendanceRoot):null;
  if(drySeal){
    if(!shifts)throw Error('Original K packing cannot operate without its original roster');
    drySeal.bindAfterOwnerReady();
  }
  if(production){
    if(!high||!shifts||!mills||!('loadedWork' in mills)||!mills.loadedWork)
      throw Error('Original Orchard production mount unconfirmed');
    production.attachDrive(mills.loadedWork);
    bindOriginalOrchardMillInventory(high.room,writers.adapters[orchard],high.world,production.bagAuthority);
    if(custody)bindOriginalOrchardKInventory(high.room,writers.adapters[orchard],high.world,custody.bagAuthority);
  }
  if(chapterScope!==null){
    if(!high||!observations||!mills||!wheat||!production||!protectFreshWorlds||readOrchardSaveHold?.()!==false)
      throw Error('Original Orchard chapter native services are not ready');
    const {world:w,room}=high,adapter=writers.adapters[orchard],readyScope=chapterScope;
    function chapterOpened(phase:'idle'|'active'){
      try{
        return openedChapterGrant(phase)&&validSave()&&ownsInstallation('ready')&&runtime(orchard)===room&&
          sim(orchard)===w&&room.id===readyScope.roomId&&w.roomId===readyScope.roomId&&room.db===adapter&&
          room.worldSaveHost===w&&room.status!==RoomStatus.CLOSED&&adapter.connection()===db&&
          readOrchardSaveHold?.()===false&&dawnCreekTransactionState(db)===phase;
      }catch{return false;}
    }
    function chapterCurrent(s:S,phase:'idle'|'active'){
      if(!chapterOpened(phase))return null;
      const a=observations?.current(s),b=a&&w.physics.bodies.get(a.actorId),v=a&&w.vitalsOf(a.actorId);
      return a&&b?.id===a.actorId&&b.radius===RADIUS_PLAYER&&v&&v.hp>0&&!v.downed&&
        room.members.get(a.actorId)?.connected===true&&chapterOpened(phase)?a:null;
    }
    const chapter=bindOrchardPersonalFirstChapter<S>({
      db,scope:readyScope,opened:chapterOpened,current:chapterCurrent,frame:()=>w.frame,
      captureFoot(s,a,step){
        const phase=dawnCreekTransactionState(db);
        if(phase!=='idle')return null;
        const current=chapterCurrent(s,'idle');
        if(current?.actorId!==a.actorId||current.visit!==a.visit||current.region!==orchard)return null;
        const actor=a.actorId,visit=a.visit,physics=w.physics,grid=w.grid,field=w.fluid,frame=w.frame;
        const body=physics.bodies.get(actor),member=room.members.get(actor),
          known=bodies.get(actor),state=room.state,player=state.players.find(p=>p.id===actor);
        if(!body||!member||!player||!known||known.body!==body||known.region!==orchard||known.visit!==visit||
           body.id!==actor||body.radius!==RADIUS_PLAYER||body.z!==0||!Number.isFinite(body.x)||!Number.isFinite(body.y))return null;
        const {x,y,z,radius}=body,tick=state.meta.tick;
        // A native jump sets vz before z changes. The same authored ground
        // foot must have actually settled both when caught and when sealed.
        const actualBody=body;
        const settled=()=>actualBody.state===BodyState.NORMAL&&w.bodyStateOf(actor)===BodyState.NORMAL&&
          actualBody.carriedBy===null&&
          actualBody.vz===0&&actualBody.z===0&&physics.groundZAt(actualBody.x,actualBody.y)===0;
        if(!settled())return null;
        const where:readonly (keyof typeof ORCHARD_CHAPTER_FEET)[]=step===1?['gate']:step===3?['granary']:['west','east'];
        const place=where.find(k=>{
          const [fx,fy]=ORCHARD_CHAPTER_FEET[k];
          return Math.floor(x)===fx&&Math.floor(y)===fy;
        });
        if(place===undefined)return null;
        const foot=ORCHARD_CHAPTER_FEET[place];
        const fixtures=place==='west'?[ORCHARD_SITES.westMill,ORCHARD_SITES.westScale]:
          place==='east'?[ORCHARD_SITES.eastMill,ORCHARD_SITES.eastScale]:place==='granary'?[ORCHARD_SITES.farmLedger]:[];
        // Pure sealing check: do not use stand()/seat()/opened(), which call
        // external authorization after a pose or an original fixture read.
        const still=(session:S,owner:Readonly<{actorId:string;visit:number}>,wanted:'idle'|'active')=>{
          if(session!==s||owner.actorId!==actor||owner.visit!==visit||dawnCreekTransactionState(db)!==wanted||
             w.frame!==frame||w.physics!==physics||w.grid!==grid||w.fluid!==field||
             room.status!==RoomStatus.OPEN||room.state!==state||state.meta.tick!==tick||
             room.worldSaveHost!==w||room.db!==adapter||room.id!==readyScope.roomId||w.roomId!==readyScope.roomId||
             room.members.get(actor)!==member||member.connected!==true||member.userId!==actor||
             state.players.find(p=>p.id===actor)!==player||bodies.get(actor)!==known||
             known.body!==body||known.region!==orchard||known.visit!==visit||physics.bodies.get(actor)!==body||
             body.id!==actor||body.x!==x||body.y!==y||body.z!==z||body.radius!==radius||!settled())return false;
          const [fx,fy]=foot,v=w.vitalsOf(actor),cell=grid.fieldsAt(fx,fy),fluidIndex=field.index(fx,fy);
          if(!v||v.downed||!Number.isFinite(v.hp)||v.hp<=0||!high?.inside(fx,fy)||
             cell.elev!==Elevation.GROUND||cell.base!==BaseFluid.GRASS||cell.floor!==2||cell.obj!==0||
             grid.isSolidAt(fx,fy)||field.amountAt(fx,fy)!==0||field.elev[fluidIndex]!==cell.elev||
             field.base[fluidIndex]!==cell.base||field.solid[fluidIndex]!==0||
             physics.isBlockedAt(x,y,radius)||physics.isBlockedAt(fx+.5,fy+.5,radius)||
             fixtures.some(f=>grid.objIdAt(...f.at)!==f.obj||field.amountAt(...f.at)!==0))return false;
          for(const other of physics.bodies.values()){
            if(other===body)continue;
            if(![other.x,other.y,other.z,other.radius].every(Number.isFinite)||other.radius<=0||
               (Math.floor(other.x)===fx&&Math.floor(other.y)===fy)||
               (Math.abs(other.z-z)<=Math.max(other.radius,radius)&&
                (Math.hypot(other.x-x,other.y-y)<other.radius+radius||
                 Math.hypot(other.x-fx-.5,other.y-fy-.5)<other.radius+radius)))return false;
          }
          return dawnCreekTransactionState(db)===wanted;
        }
        return still(s,a,'idle')?Object.freeze({place,still}):null;
      },
      origin:(s,root,step)=>bridge.ownOrchardChapterOrigin(s,root,step),
      survey:(s,root,side)=>mills.readForChapter(s,root,side),
      ownJ:(s,root,request)=>wheat.readJForChapter(s,root,3,request),
      unpaid:(s,root,a,request)=>production?.unpaidForChapter(s,root,a,request)===true,
      ownMills:(s,root,j)=>production?.readForChapter(s,root,j)??null,
      ...(localK===null?{}:{ownsLocalKReadRoot:(s:S,root:object,a:Readonly<{actorId:string;visit:number}>)=>
        a.actorId===ownerId&&personalKCallCurrent(s,'custody',a)&&custody?.ownsReadRoot(s,root)===true}),
    });
    if(!chapterOpened('idle'))throw Error('Original Orchard chapter attachment is not idle');
    db.transaction(()=>chapter.install());
    if(chapter.registered().length!==4)throw Error('Original Orchard chapter installation unconfirmed');
    orchardChapter=chapter;
  }
  // Only decorate the existing private lookup of a published pickup. Speech
  // does not drive the crop action, claim stock now, or attest any duty.
  type WheatActions=NonNullable<typeof wheat>['actions'];
  type CropRead=ReturnType<WheatActions['crops']['inspect']>;
  type OwnCropReceipt=Extract<CropRead,{status:'own-crop-receipt'}>;
  type CropReadWithAfterword=Exclude<CropRead,OwnCropReceipt>|(OwnCropReceipt&{
    readonly residentAfterword?:Readonly<{id:string;name:string;frame:number;line:string}>;
  });
  type JActions=NonNullable<WheatActions['crops']['grainReservation']>;
  type JReserve=ReturnType<JActions['reserve']>;
  type JAfterword=JReserve & Readonly<{residentAfterword?:Readonly<{id:string;name:string;frame:number;line:string}>}>;
  type WheatWithAfterword=Omit<WheatActions,'crops'>&{readonly crops:
      Omit<WheatActions['crops'],'inspect'|'grainReservation'>&{
    readonly inspect:(s:S,request?:unknown)=>CropReadWithAfterword;
    readonly grainReservation?:Omit<JActions,'reserve'>&{readonly reserve:(s:S,request:string)=>JAfterword};
  }};
  function withPickupAfterword(actions:WheatActions,host:OrchardObservationHost<S>,
      nearby:NonNullable<typeof residents>['nearby']):WheatWithAfterword{
    const {crops}=actions;
    function viewer(s:S){
      if(dawnCreekTransactionState(db)!=='idle')return null;
      const a=host.current(s),frame=host.world.frame;
      const body=a&&host.world.physics.bodies.get(a.actorId);
      return a&&body&&dawnCreekTransactionState(db)==='idle'
        ?{actorId:a.actorId,visit:a.visit,frame,body,x:body.x,y:body.y,z:body.z}:null;
    }
    return Object.freeze({...actions,crops:Object.freeze({...crops,inspect(s:S,request?:unknown):CropReadWithAfterword{
      if(typeof request!=='string')return crops.inspect(s,request);
      let before:ReturnType<typeof viewer>=null;
      try{before=viewer(s);}catch{/* The original receipt is independent of conversation. */}
      const receipt=crops.inspect(s,request);
      if(!before||receipt.status!=='own-crop-receipt'||receipt.action!=='pickup'||receipt.request!==request||
          receipt.visit!==before.visit||receipt.bagDelta!==2||receipt.groundDelta!==-2)return receipt;
      try{
        const seen=nearby(s);
        if(seen.status!=='nearby-residents'||seen.visit!==before.visit||seen.frame!==before.frame)return receipt;
        const hezi=seen.people.find(p=>p.id==='r2-orchard-hezi'),now=viewer(s);
        if(!hezi||!now||now.actorId!==before.actorId||now.visit!==before.visit||
            now.frame!==before.frame||now.body!==before.body||now.x!==before.x||now.y!==before.y||now.z!==before.z)return receipt;
        return Object.freeze({...receipt,residentAfterword:Object.freeze({
          id:hezi.id,name:hezi.name,frame:seen.frame,
          line:'你那回亲手拾回了两粒麦。留种前先看看袋里；要是还有，挑一粒收好，在袋角系道蓝线。'
        })});
      }catch{return receipt;}
    }})});
  }
  /** Only the existing original J reserve action may get a line. A lookup,
   * duplicate request, cancel, reconciliation, old cold row or story/stock
   * operation is not the newly published original receipt. */
  function withJReserveAfterword(actions:WheatWithAfterword):WheatWithAfterword{
    const j=actions.crops.grainReservation,rootedResidents=residents;
    if(!j||!orchardGrainReservation||!shifts||!rootedResidents||chapterScope!==null)return actions;
    return Object.freeze({...actions,crops:Object.freeze({...actions.crops,
      grainReservation:Object.freeze({...j,reserve(s:S,request:string):JAfterword{
        let pin:ReturnType<typeof pinOwnOrchardReceiptListener>=null;
        try{pin=pinOwnOrchardReceiptListener(s);}catch{/* The old reserve is independent. */}
        const receipt=j.reserve(s,request);
        if(!pin||receipt.status!=='own-orchard-j-reservation'||receipt.state!=='reserved'||
            receipt.request!==request||receipt.visit!==pin.visit||receipt.frame!==pin.frame||
            !isActualNewOriginalJReserveReply(db,receipt))return receipt;
        try{
          const duty=rootedResidents.readOwnedShiftConversation(s,'farm',pin.actorId,pin.visit);
          if(!duty||duty.status!=='on-duty'||duty.personId!=='r2-orchard-hezi'||duty.revision!==1||
              duty.visit!==pin.visit||duty.frame!==pin.frame||!pin.current())return receipt;
          const speaker=rootedResidents.finalShiftConversation(duty,pin.body);
          if(!speaker||speaker.id!==duty.personId||!pin.current())return receipt;
          // The #938 authored card contributes words only. It is never a
          // posting, role, signup or chapter predicate.
          const regional=r2RegionalResidentLifeFor(orchard,ORCHARD_MAP),site=ORCHARD_SITES.farmLedger;
          const card=regional?.rows.find(r=>r.role==='orchard-grain-keeper'&&r.person===speaker.id);
          if(regional?.provenance!=='original-seasonal-roster-only'||!card||card.name!==speaker.name||
              card.clock!=='original-orchard-shift'||card.task!=='stage-two-loads'||
              card.listener[0]!==ORCHARD_NODES.farm[0]||card.listener[1]!==ORCHARD_NODES.farm[1]||
              card.post[0]!==Math.floor(duty.x)||card.post[1]!==Math.floor(duty.y)||
              card.fixture[0]!==site.at[0]||card.fixture[1]!==site.at[1]||card.fixture[2]!==site.obj||
              !pin.current())return receipt;
          return Object.freeze({...receipt,residentAfterword:Object.freeze({...speaker,line:card.afterOwnProof})});
        }catch{return receipt;}
      }})
    })});
  }
  const firstWheat:WheatWithAfterword|null=wheat&&observations&&residents&&orchardResidents===ORCHARD_FIRST_ROSTER
    ?withJReserveAfterword(withPickupAfterword(wheat.actions,observations,residents.nearby)):wheat?.actions??null;
  /** Read the original own receipt near the actual resident, never wrap
   * grind/handoff, reconcile, another visit, a cold-only row or a writer. */
  function pinOwnOrchardReceiptListener(s:S){
    if(!observations||!high||!shifts||!residents||chapterScope!==null||
        dawnCreekTransactionState(db)!=='idle'||draining||placing||transferring)return null;
    const view=observations.current(s);
    if(!view)return null;
    const {actorId,visit}=view,{room,world}=high,physics=world.physics,grid=world.grid,
      frame=world.frame,original=bodies.get(actorId),body=physics.bodies.get(actorId),store=writers.adapters[orchard];
    if(!body||!original||original.body!==body||original.visit!==visit||original.region!==orchard||body.id!==actorId)
      return null;
    const sameMember=room.pinOriginalDetachedLowlandsActor(store,world,actorId);
    if(!sameMember)return null;
    const {x,y,z,radius}=body;
    const current=()=>{
      const v=world.vitalsOf(actorId);
      return !draining&&!placing&&!transferring&&!retired&&dawnCreekTransactionState(db)==='idle'&&
        world.frame===frame&&world.grid===grid&&world.physics===physics&&bodies.get(actorId)===original&&
        body.x===x&&body.y===y&&body.z===z&&body.radius===radius&&!world.isPlayerAfk(actorId)&&
        !!v&&!v.downed&&Number.isFinite(v.hp)&&v.hp>0&&sameMember();
    };
    return current()?Object.freeze({actorId,visit,frame,body,current}):null;
  }
  type OriginalShiftDesk='farm'|'west'|'east'|'ferry';
  type OriginalShiftRead=ReturnType<NonNullable<typeof shifts>['farm']>;
  type ShiftOpening=Readonly<{residentOpening?:Readonly<{id:string;name:string;frame:number;line:string}>}>;
  /** Existing selected roster's already verified duty read, never a new
   * appointment, completed work receipt or opening of another map. */
  function readOriginalOrchardShiftOpening(s:S,desk:OriginalShiftDesk):OriginalShiftRead & ShiftOpening{
    const read=shifts![desk];
    let listener:ReturnType<typeof pinOwnOrchardReceiptListener>=null;
    try{
      if(orchardResidents===ORCHARD_FIRST_ROSTER&&orchardShifts===ORCHARD_DAY_SHIFTS&&
          chapterScope===null&&readOriginalNodeSqliteNativeTransactionActive(db)===false)
        listener=pinOwnOrchardReceiptListener(s);
    }catch{/* Optional words never change the old reading. */}
    const result=read(s);
    if(!listener||!high||!observations||!residents||result.status!=='on-duty'||
        result.desk!==desk||result.visit!==listener.visit||result.frame!==listener.frame||result.revision!==1)return result;
    try{
      const a=listener,world=high.world,{physics,grid,fluid,vitals}=world,body=a.body,
        hp=vitals.get(a.actorId),foot=ORCHARD_NODES[desk];
      const descriptor=desk==='farm'?['orchard-grain-keeper','r2-orchard-hezi',ORCHARD_SITES.farmLedger,'stage-two-loads'] as const:
        desk==='west'?['west-mill-keeper','r2-orchard-laojiang',ORCHARD_SITES.westScale,'stage-two-loads'] as const:
        desk==='east'?['east-mill-keeper','r2-orchard-laojiang',ORCHARD_SITES.eastScale,'stage-two-loads'] as const:
          ['ferry-receiver','r2-orchard-ferryman',ORCHARD_SITES.ferryLedger,'first-mill-load'] as const;
      const [role,person,site,task]=descriptor;
      if(result.personId!==person||result.role!==`orchard-valley:${role}`)return result;
      const physical=()=>{
        const position=world.playerPosition(a.actorId),tile=grid.fieldsAt(...foot);
        for(const other of physics.bodies.values()){
          if(other===body)continue;
          if(![other.x,other.y,other.z,other.radius].every(Number.isFinite)||other.radius<=0||
              (Math.abs(other.z-body.z)<=Math.max(other.radius,body.radius)&&
               Math.hypot(other.x-body.x,other.y-body.y)<other.radius+body.radius))return false;
        }
        return world.grid===grid&&world.fluid===fluid&&world.physics===physics&&world.vitals===vitals&&
          physics.bodies.get(a.actorId)===body&&body.id===a.actorId&&vitals.get(a.actorId)===hp&&
          !!hp&&!hp.downed&&Number.isFinite(hp.hp)&&hp.hp>0&&body.radius===RADIUS_PLAYER&&
          body.state===BodyState.NORMAL&&world.bodyStateOf(a.actorId)===BodyState.NORMAL&&
          body.carriedBy===null&&body.carrying===null&&body.z===0&&body.vz===0&&
          !!position&&position.x===body.x&&position.y===body.y&&position.z===body.z&&
          Math.floor(body.x)===foot[0]&&Math.floor(body.y)===foot[1]&&
          physics.groundZAt(body.x,body.y)===0&&!physics.isBlockedAt(body.x,body.y,body.radius)&&
          tile.elev===Elevation.GROUND&&tile.base===BaseFluid.GRASS&&tile.floor===2&&tile.obj===0&&
          !grid.isSolidAt(...foot)&&fluid.amountAt(...foot)===0;
      };
      if(!a.current()||!physical())return result;
      const cardSet=r2RegionalResidentLifeFor(orchard,ORCHARD_MAP);
      const card=cardSet?.rows.find(r=>r.role===role&&r.person===person);
      if(cardSet?.provenance!=='original-seasonal-roster-only'||!card||
          card.clock!=='original-orchard-shift'||card.task!==task||
          card.listener[0]!==foot[0]||card.listener[1]!==foot[1]||
          card.post[0]!==Math.floor(result.x)||card.post[1]!==Math.floor(result.y)||
          card.fixture[0]!==site.at[0]||card.fixture[1]!==site.at[1]||card.fixture[2]!==site.obj)return result;
      // Re-read the original same-person duty under the real current visit,
      // then finish with the original actual native NPC body/foot and LOS.
      const confirmed=residents.readOwnedShiftConversation(s,desk,a.actorId,a.visit);
      if(!confirmed||confirmed.status!=='on-duty'||confirmed.desk!==result.desk||
          confirmed.role!==result.role||confirmed.personId!==result.personId||confirmed.revision!==result.revision||
          confirmed.visit!==result.visit||confirmed.frame!==result.frame||confirmed.x!==result.x||confirmed.y!==result.y||
          !a.current()||!physical())return result;
      const speaker=residents.finalShiftConversation(confirmed,body);
      if(!speaker||speaker.id!==person||speaker.name!==card.name||speaker.frame!==a.frame||
          !a.current()||!physical()||readOriginalNodeSqliteNativeTransactionActive(db)!==false)return result;
      return Object.freeze({...result,residentOpening:Object.freeze({...speaker,line:card.opening})});
    }catch{return result;}
  }
  const presentedShifts=shifts&&orchardResidents===ORCHARD_FIRST_ROSTER&&chapterScope===null?
    Object.freeze({farm:(s:S)=>readOriginalOrchardShiftOpening(s,'farm'),west:(s:S)=>readOriginalOrchardShiftOpening(s,'west'),
      east:(s:S)=>readOriginalOrchardShiftOpening(s,'east'),ferry:(s:S)=>readOriginalOrchardShiftOpening(s,'ferry')}):shifts;
  type MillRead=ReturnType<NonNullable<typeof production>['readOwn']>;
  type FerryRead=ReturnType<NonNullable<typeof custody>['actions']['readOwn']>;
  type Dialogue=Readonly<{residentAfterword?:Readonly<{id:string;name:string;frame:number;line:string}>}>;
  function withMillAfterword(s:S,request:unknown):(MillRead & Dialogue){
    const read=production!.readOwn;
    if(typeof request!=='string')return read(s,request);
    let pin:ReturnType<typeof pinOwnOrchardReceiptListener>=null;
    try{pin=pinOwnOrchardReceiptListener(s);}catch{/* Conversation is optional. */}
    const receipt=read(s,request);
    if(!pin||!shifts||!residents||receipt.status!=='own-orchard-mill-scale-receipt'||
       receipt.request!==request||receipt.visit!==pin.visit||receipt.itemId!==163||receipt.produced!==1)return receipt;
    try{
      const own=read(s,request);
      if(own.status!==receipt.status||own.visit!==receipt.visit||own.request!==receipt.request||
          own.j!==receipt.j||own.side!==receipt.side||own.frame!==receipt.frame||
          own.scale[0]!==receipt.scale[0]||own.scale[1]!==receipt.scale[1]||own.itemId!==163||own.produced!==1)return receipt;
      const duty=residents.readOwnedShiftConversation(s,receipt.side,pin.actorId,pin.visit);
      if(!duty||duty.status!=='on-duty'||duty.personId!=='r2-orchard-laojiang'||duty.revision!==1||duty.visit!==pin.visit||
         duty.frame!==pin.frame||!pin.current())return receipt;
      const speaker=residents.finalShiftConversation(duty,pin.body);
      if(!speaker||!pin.current())return receipt;
      return Object.freeze({...receipt,residentAfterword:Object.freeze({...speaker,line:receipt.side==='west'?
        '西磨的原秤记了一份粉。另一座磨若还没做，去东边核你自己的那一袋；留种那粒不进磨。':
        '东磨的原秤记了一份粉。两张原秤单都在你手里，才去渡市问本地交托；留种那粒不进磨。'})});
    }catch{return receipt;}
  }
  function withKAfterword(s:S,request:unknown):(FerryRead & Dialogue){
    const read=custody!.actions.readOwn;
    if(typeof request!=='string')return read(s,request);
    let pin:ReturnType<typeof pinOwnOrchardReceiptListener>=null;
    try{pin=pinOwnOrchardReceiptListener(s);}catch{/* Conversation is optional. */}
    const receipt=read(s,request);
    if(!pin||!shifts||!residents||receipt.status!=='own-orchard-k-receipt'||receipt.custody!=='held-at-k'||
        receipt.request!==request||receipt.visit!==pin.visit||receipt.itemId!==163||receipt.count!==2)return receipt;
    try{
      const own=read(s,request);
      if(own.status!==receipt.status||own.request!==receipt.request||own.j!==receipt.j||own.visit!==receipt.visit||
          own.desk[0]!==receipt.desk[0]||own.desk[1]!==receipt.desk[1]||own.itemId!==163||own.count!==2||
          own.custody!=='held-at-k')return receipt;
      const duty=residents.readOwnedShiftConversation(s,'ferry',pin.actorId,pin.visit);
      if(!duty||duty.status!=='on-duty'||duty.personId!=='r2-orchard-ferryman'||duty.revision!==1||duty.visit!==pin.visit||
          duty.frame!==pin.frame||!pin.current())return receipt;
      const speaker=residents.finalShiftConversation(duty,pin.body);
      if(!speaker||!pin.current())return receipt;
      return Object.freeze({...receipt,residentAfterword:Object.freeze({...speaker,
        line:'你这张原收条写的是两份粉在渡市交托。它不是船票，也没说货已经过了河。'})});
    }catch{return receipt;}
  }
  // The original three rooms are already ready. A failed fourth installation
  // is quarantined in its own scope, never a reason to revoke their writers.
  let fourthRoom:ReturnType<typeof installSealedWindpassRoom>|null=null;
  if(fourth){
    try{
      if(validSave()&&ownsInstallation('ready')&&openedFourth())
        fourthRoom=installSealedWindpassRoom(db,domain,ownerId,installation,fourth,options.clock,openedFourth);
    }catch{/* Keep the sealed candidate pending, without retrying or weakening the original SQLite boundary. */}
  }
  // #777 is not recoverable as an active visit. Only an explicitly selected
  // new file enters this branch, after the original rooms are already ready.
  if(first){
    try{
      const grant=()=>openedFirst()&&openedSave()&&ownsInstallation('ready');
      if(!protectFreshWorlds||!readCreekSaveHold||!grant())throw Error('Private Windpass original store unavailable');
      const wind=installWindpassFirstNativeRoom(db,writers.adapters[windpass],domain,ownerId,installation,first,options.clock,grant,
        withBamboo===WINDPASS_BAMBOO_WALK);
      const original=Object.freeze({room:rt,world,store:writers.adapters[creek]});
      const both=Object.freeze({db,domain,installation,revision:first.revision,creek:original,windpass:wind.port});
      activeWind=wind;
      if(openedBamboo()){
        try{
          bambooWalk=bindWindpassBambooWalk<S>({
            room:wind.port.room,world:wind.port.world,
            nativeKnown:()=>!placing&&!transferring&&!draining&&!arrivalUnconfirmed&&!retired&&!windLoop?.blocked()&&
              canWrite()&&pin?.()===true&&ownsInstallation('ready')&&dawnCreekTransactionState(db)==='idle'&&wind.nativeKnown(),
            current:s=>grant()?seat(s):null,currentSessionOf:a=>authority.currentSessionOf(a),
            markerIsOriginal:wind.markerIsOriginal,
            runNativeFrame:(a,hold,run)=>writers.runPrivateWindpassBambooFrame(a.actorId,a.visit,hold,run),
            holdNativeFrame:()=>writers.holdPrivateWindpassBambooFrame(),
            mayWalk:(s,a)=>openedBamboo()&&authority.mayWalkWindpassBamboo?.(s,a)===true,
            nativeWriter:a=>{
              const boundBody=bodies.get(a.actorId), originalWriter=writers.pinPrivateWindpassWriter(a.actorId,a.visit);
              if(boundBody?.region!==windpass||boundBody.visit!==a.visit||!originalWriter)return null;
              return Object.freeze({body:boundBody.body,current:()=>bodies.get(a.actorId)===boundBody&&originalWriter()});
            },
          });
        }catch{/* Optional walk refusal does not revoke an otherwise valid W0 pilot. */}
      }
      function ownCreekChapter<T>(read:()=>T):T{
        ownWindpassChapterProof=true;
        try{return read();}finally{ownWindpassChapterProof=false;}
      }
      windLoop=bindCreekWindpassFirstLoop<S>(db,domain,installation,{
        opened:()=>grant()&&activeWind===wind?both:null,
        idleOtherTransfers:()=>!placing&&!transferring&&!draining&&!arrivalUnconfirmed&&!retired&&
          !benchPaused&&!wheatPaused&&!millWaterHeld&&!millWorkHeld&&!kCustodyHeld&&!kDrySealHeld&&!kDrySealInvoking&&bridge.unconfirmedCrossing()===null,
        seatOf:s=>authority.seatOf(s),currentSessionOf:a=>authority.currentSessionOf(a),
        hasOwnCharacter:a=>authority.hasOwnCharacter(a),
        sourceVisitRevoked:(a,from,visit)=>authority.detachedVisit?.(a,from,visit)==='revoked',
        mayDepart(s){
          const a=authority.seatOf(s);
          return !!a&&a.region===creek&&same(a,domain)&&authority.currentSessionOf(a.actorId)===s&&
            authority.mayDepartToWindpass?.(s,Object.freeze({...a}))===true;
        },
        departureClear(s){
          const a=authority.seatOf(s);
          return validSave()&&!!a&&a.region===creek&&same(a,domain)&&authority.currentSessionOf(a.actorId)===s&&
            !post?.holdsMail(a.actorId)&&!workshop.authority.hasHeldHandoff(a.actorId);
        },
        otherNativeRoomsEmptyFor:a=>([dawn,orchard] as const).every(r=>absent(r,a)),
        originalOwnHandoff:s=>ownCreekChapter(()=>bridge.creek.ownHandoff(s)),
        verifiesDepartureInOriginalRoot:(s,p)=>ownCreekChapter(()=>bridge.creek.verifiesDeparture(s,p)),
        nativeSaveKnown:side=>{
          if(side===creek)return readCreekSaveHold?.()===false;
          if(!bambooWalk)return wind.nativeReady(); // Original W0 station-only.
          if(bambooWalk.held())return false;
          const phase=dawnCreekTransactionState(db);
          if(phase==='idle')return wind.nativeKnown();
          // ORIGINAL crossing owns this exact ACTIVE native call. Unlike
          // the moving actor's idle read, it can use a prior committed page
          // but must not make an uncommitted row a new proof.
          return phase==='active'&&windLoop?.nativeWriteWindow()===true&&wind.nativeKnown('active');
        },
        ...(bambooWalk?{nativeSourceCheckpointConfirmed:(side:typeof creek|typeof windpass)=>
          side===creek?readCreekSaveHold?.()===false:!bambooWalk?.held()&&wind.sourceSaveConfirmed()}:{}),
        bodies,writers,
      });
    }catch{/* Never start it again on this database or infer fresh authority. Old rooms remain independent. */}
  }
  if(southOpen!==null){
    const selection=southOpen.selection;
    const grant=(active:boolean)=>southReserved&&southOpen.current(active?'active':'idle')&&openedSave()&&
      exactCreekWitnessInstallation()&&knownSouthColdFormat()&&dawnCreekTransactionState(db)===(active?'active':'idle');
    const sameCreekWaterRoot=world.pinPrivateCreekKilnSouthWaterRoot(roomDb);
    if(!protectFreshWorlds||!sameCreekWaterRoot?.()||!grant(false))
      throw Error('No original Creek–Kiln installation owner');
    const target=installPrivateCreekKilnSouthNativeRoom({
      db,store:writers.adapters[kiln],domain,installation,ownerId,dawnRoomId:roomId,creekRoomId,
      roomId:selection.roomId,clock:options.clock,revision:selection.revision,mapVersion:selection.mapVersion,authorized:grant,
    });
    activeSouth=target;
    const original=Object.freeze({room:rt,world,store:roomDb});
    const originalDawn=Object.freeze({room:runtime(dawn),world:sim(dawn),store:writers.adapters[dawn]});
    const both=Object.freeze({db,domain,installation,revision:selection.revision,
      dawn:originalDawn,creek:original,kiln:target.port,pureSavedPair});
    function pureSavedPair(){
      return hasOriginalCreekCheckpoint&&sourceWaterKnown()&&target.publicationKnown();
    }
    let hasOriginalCreekCheckpoint=false;
    function sourceWaterKnown(){
      const s=loadWorldState(roomDb,creekRoomId);
      if(sameCreekWaterRoot?.()!==true||!s?.fluid_blob||!world.matchesPrivateCreekKilnSouthWaterPage(roomDb,s))return false;
      const now=packFluidAmounts(world.fluid),saved=s.fluid_blob;
      return now.length===saved.length&&now.every((n,i)=>n===saved[i]);
    }
    function originalCreekCheckpoint(){
      const s=rt.lastSaveReport;
      if(!grant(false)||!s||s.tick!==rt.state.meta.tick||s.memRow!==1||s.systemsRow!==1||
          s.hpSaved!==1||s.hpSkipped||s.ledgerSaved!==1||s.ledgerDropped||s.systemsDropped||
          world.dirtyChunkCount()!==0||!sourceWaterKnown())return false;
      hasOriginalCreekCheckpoint=true;
      return grant(false);
    }
    function ownSouthProof<T>(read:()=>T):T{
      ownSouthChapterProof=true;
      try{return read();}finally{ownSouthChapterProof=false;}
    }
    southLoop=bindCreekKilnSouthFirstLoop<S>(db,domain,installation,{
      opened(){
        const phase=dawnCreekTransactionState(db);
        return phase!=='unknown'&&grant(phase==='active')&&activeSouth===target?both:null;
      },
      idleOtherTransfers:()=>!placing&&!transferring&&!draining&&!arrivalUnconfirmed&&!retired&&
        !benchPaused&&!wheatPaused&&!millWaterHeld&&!millWorkHeld&&!kCustodyHeld&&!kDrySealHeld&&!kDrySealInvoking&&bridge.unconfirmedCrossing()===null,
      seatOf:s=>authority.seatOf(s),currentSessionOf:a=>authority.currentSessionOf(a),
      hasOwnCharacter:a=>a===ownerId&&authority.hasOwnCharacter(a),
      sourceVisitRevoked:(a,from,visit)=>authority.detachedVisit?.(a,from,visit)==='revoked',
      mayDepart(s){
        const a=authority.seatOf(s);
        return !!a&&a.actorId===ownerId&&a.region===creek&&same(a,domain)&&authority.currentSessionOf(a.actorId)===s&&
          southOpen.depart(s,Object.freeze({...a}))&&authority.currentSessionOf(a.actorId)===s;
      },
      departureClear(s){
        const a=authority.seatOf(s);
        return validSave()&&!!a&&a.actorId===ownerId&&a.region===creek&&same(a,domain)&&authority.currentSessionOf(a.actorId)===s&&
          !post?.holdsMail(a.actorId)&&!workshop.authority.hasHeldHandoff(a.actorId);
      },
      otherNativeRoomsEmptyFor:a=>absent(dawn,a)&&([dawn,creek,kiln] as const).every(r=>[...runtime(r).members.keys()].every(id=>id===a)),
      originalOwnHandoff:s=>ownSouthProof(()=>bridge.creek.ownHandoff(s)),
      verifiesDepartureInOriginalRoot:(s,p)=>ownSouthProof(()=>bridge.creek.verifiesDeparture(s,p)),
      nativeSaveKnown(side){
        const phase=dawnCreekTransactionState(db);
        if(phase==='unknown'||!grant(phase==='active'))return false;
        if(side===kiln)return target.nativeSaveKnown(phase==='active');
        // This is a root pin, not a claim that the pre-D1/D2/D3 objects
        // or the new water are already persisted. Only the first native
        // source checkpoint can certify the current committed pair.
        return sameCreekWaterRoot?.()===true&&(hasOriginalCreekCheckpoint?sourceWaterKnown():phase==='idle');
      },
      nativeSourceCheckpointConfirmed:side=>side===creek?originalCreekCheckpoint():target.sourceCheckpointConfirmed(),
      bodies,writers,
    });
  }
  const kilnSouth=southOpen&&southLoop?Object.freeze({
    status(){
      try{
        return Object.freeze({status:southLoop?.held()?'private-kiln-south-held' as const:
          liveSouthKnown()?'private-kiln-south-ready' as const:'private-kiln-south-unavailable' as const,
          publicEntry:false as const,mapVersion:KILN_SOUTH_LANDING_MAP});
      }catch{return Object.freeze({status:'private-kiln-south-unavailable' as const,publicEntry:false as const});}
    },
    crossOwn:(s:S,request:unknown)=>southLoop!.crossOwn(s,request),
    reconcileOwn:(s:S,request:unknown)=>southLoop!.reconcileOwn(s,request),
    readK0(s:S){
      const a=seat(s),p=activeSouth?.port;
      if(a?.region!==kiln||!p||!liveSouthKnown()||!p.room.pinNativeKilnSouthFirstVisitActor(p.store,p.world,a.actorId)?.())return null;
      const pos=p.world.playerPosition(a.actorId);
      if(!pos||pos.x!==14.5||pos.y!==11.5||pos.z!==0)return null;
      return Object.freeze({status:'own-private-k0-landing' as const,visit:a.visit,position:Object.freeze({...pos}),
        mapVersion:KILN_SOUTH_LANDING_MAP,publicEntry:false as const});
    },
  }):null;
  const pilot=first?Object.freeze({
    status(){
      try{
        if(placing||transferring||draining||!openedFirst()||!windLoop||!liveWindKnown())
          return Object.freeze({status:'private-first-loop-pending' as const,publicEntry:false as const});
        return Object.freeze({status:windLoop.held()?'private-first-loop-held' as const:'private-first-loop-ready' as const,
          publicEntry:false as const,mapVersion:WINDPASS_FIRST_VISIT_MAP});
      }catch{return Object.freeze({status:'private-first-loop-pending' as const,publicEntry:false as const});}
    },
    crossOwn:(s:S,request:unknown)=>windLoop?.crossOwn(s,request)??deny('private-first-loop-unavailable'),
    reconcileOwn:(s:S,request:unknown)=>windLoop?.reconcileOwn(s,request)??deny('private-first-loop-unavailable'),
  }):null;
  const pendingFourth=()=>Object.freeze({status:'sealed-terrain-pending' as const,publicEntry:false as const});
  // Both individually selected author editions share the existing Orchard
  // ingress fence. An ordinary or any other edition retains the original ports.
  const dedicatedAuthorIngress=chapterEdition!==null||authorPair!==null||southOpen!==null;
  /** An explicit selected #845 local action. Pay no extra flour or seed:
   * the existing second original mill commits and publishes first. The
   * separate original personal milestone then verifies both real scales. */
  function workAndFileOwnOrchardSecondMill(s:S,input:unknown){
    const next=Object.freeze({status:'read-original-mill-or-personal-journal' as const});
    const refused=Object.freeze({status:'original-personal-second-mill-not-ready' as const});
    if(chapterScope===null||!orchardChapter||!production)return refused;
    let invoked=false;
    try{
      if(input===null||typeof input!=='object'||Object.getPrototypeOf(input)!==Object.prototype||
          Reflect.ownKeys(input).length!==3)return refused;
      const data=(k:string):unknown=>{
        const desc=Object.getOwnPropertyDescriptor(input,k);
        return desc&&Object.hasOwn(desc,'value')?desc.value:undefined;
      };
      const wheel=data('wheel'),millRequest=data('millRequest'),chapterRequest=data('chapterRequest');
      const requestKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
      if((wheel!=='west'&&wheel!=='east')||!requestKey(millRequest)||!requestKey(chapterRequest)||
         millRequest===chapterRequest||!orchardChapterIdle())return refused;
      const pin=orchardChapter.pinOwnSecondMillAction(s,wheel,chapterRequest);
      if(!pin||pin.j===millRequest||!pin.current())return refused;
      invoked=true;
      const result=production.workSecondForPersonalChapter(s,pin,millRequest);
      if(result.scale.status!=='own-orchard-mill-scale-receipt'){
        if(!pin.bodyCurrent()||result.scale.reason==='orchard-mill-outcome-unconfirmed')return next;
        return Object.freeze({status:'original-second-mill-not-completed' as const,reason:result.scale.reason});
      }
      const scale=result.scale;
      if(!result.freshSecond||scale.request!==millRequest||scale.j!==pin.j||scale.side!==wheel||
         scale.frame!==pin.frame||scale.visit!==pin.visit||!pin.bodyCurrent())return next;
      const pending=Object.freeze({status:'second-original-mill-paid-personal-read-pending' as const,scale});
      if(!pin.current())return pending;
      const chapter=orchardChapter.actions.witnessOwnMills(s,chapterRequest);
      if(!pin.bodyCurrent())return next;
      return chapter.status==='own-orchard-first-milestones'&&chapter.visit===pin.visit&&
        chapter.thisVisit[3]==='orchard-valley:own-first-mill-work'?
        Object.freeze({status:'second-original-mill-paid-and-own-milestone' as const,scale,chapter}):pending;
    }catch{return invoked?next:refused;}
  }
  /** Only the already selected #845 owner and current native Orchard visit.
   * The original room, body, writer, frame and 9 live pages are observed; no
   * C/S carrier, route grant, step, checkpoint or new room is attached here. */
  function readOwnOrchardHighBankRoutes(s:S){
    try{
      if(formal!==null||chapterEdition===null||!chapterPin||chapterPin.ownerId!==ownerId||
        !chapterScope||!high||!orchardChapter||!protectFreshWorlds||placing||transferring||draining||
        arrivalUnconfirmed||readOrchardSaveHold?.()!==false||!hasOriginalNodeSqliteAdapter(db)||
        dawnCreekTransactionState(db)!=='idle'||!validSave()||!ownsInstallation('ready'))return null;
      const chapter=orchardChapter,a=seat(s);
      if(!a||a.actorId!==ownerId||a.region!==orchard||!Number.isSafeInteger(a.visit)||a.visit<2)return null;
      const actor=a.actorId,visit=a.visit,scopeAt=chapterScope,w=high.world,rr=high.room,store=writers.adapters[orchard];
      const body=w.physics.bodies.get(actor),known=bodies.get(actor),member=rr.members.get(actor),
        vitality=w.vitalsOf(actor),state=rr.state,frame=w.frame,tick=state.meta.tick;
      const physics=w.physics,grid=w.grid,fluid=w.fluid,player=rr.playerState(actor);
      if(!body||body.id!==actor||body.radius!==RADIUS_PLAYER||!known||known.body!==body||
        known.region!==orchard||known.visit!==visit||!member||!member.connected||member.userId!==actor||
        !vitality||!Number.isFinite(vitality.hp)||vitality.hp<=0||vitality.downed||!player||
        rr.members.size!==1||w.playerCount!==1||rr.id!==scopeAt.roomId||w.roomId!==scopeAt.roomId||
        rr.db!==store||rr.worldSaveHost!==w||SqliteDb.prototype.connection.call(store)!==db)return null;
      const pose=Object.freeze({x:body.x,y:body.y,z:body.z});
      if(![pose.x,pose.y,pose.z,body.vz].every(Number.isFinite)||pose.x<0||pose.x>=48||pose.y<0||pose.y>=30||
        !Number.isSafeInteger(frame)||frame<0||!Number.isSafeInteger(tick)||tick<0)return null;
      const velocity=body.vz,mode=body.state,carried=body.carriedBy,carrying=body.carrying,worldMode=w.bodyStateOf(actor),
        hp=vitality.hp,native=rr.pinOriginalDetachedLowlandsActor(store,w,actor),
        durable=bridge.pinOriginalPublishedVisit(actor,orchard,visit,ORCHARD_MAP),
        writer=writers.pinOriginalPublishedWriter(actor,orchard,visit);
      const dataVersion=db.get('PRAGMA main.data_version',[])?.data_version,
        changes=db.get('SELECT total_changes() AS observed',[])?.observed;
      if(!native||!durable||!writer||typeof dataVersion!=='number'||!Number.isSafeInteger(dataVersion)||
        typeof changes!=='number'||!Number.isSafeInteger(changes)||changes<0)return null;
      const dryPose=()=>{
        const x=Math.floor(pose.x),y=Math.floor(pose.y),f=grid.fieldsAt(x,y),j=fluid.index(x,y);
        return mode===BodyState.NORMAL&&worldMode===BodyState.NORMAL&&carried===null&&carrying===null&&
          pose.z===0&&velocity===0&&f.elev===Elevation.GROUND&&f.base===BaseFluid.GRASS&&
          f.floor===2&&f.obj===0&&canEnter(null,f,0)&&!grid.isSolidAt(x,y)&&
          fluid.elev[j]===f.elev&&fluid.base[j]===f.base&&fluid.solid[j]===0&&fluid.amount[j]===0&&
          physics.groundZAt(pose.x,pose.y)===0&&!physics.isBlockedAt(pose.x,pose.y,RADIUS_PLAYER);
      };
      const captured=captureOriginalOrchardHighBankAxes(w),settledDry= dryPose();
      if(!captured||captured.frame!==frame||orchardResidents!==ORCHARD_FIRST_ROSTER)return null;
      // Read the existing live roster, not the ordinary static npcFrame()
      // home fallback. An absent actual resident is never drawn at its home.
      const readPeople=()=>{
        const live=w.npcWirePositions(),list:{id:string;name:string;x:number;y:number}[]=[];
        if(live===null)return null;
        for(const p of live){
          const rows=ORCHARD_FIRST_ROSTER.adults.filter(n=>n.id===p.id);
          if(rows.length!==1||list.some(n=>n.id===p.id)||![p.x,p.y].every(Number.isFinite)||
            p.x<0||p.x>=48||p.y<0||p.y>=30)return null;
          list.push(Object.freeze({id:p.id,name:rows[0].name,x:p.x,y:p.y}));
        }
        return Object.freeze(list);
      };
      const people=readPeople(),bytes=rr.snapshotFor(actor),pkt=decodePacket(bytes);
      const roomsSeen=pkt.upserts.filter(e=>e.kind===EntityKind.ROOM),playersSeen=pkt.upserts.filter(e=>e.kind===EntityKind.PLAYER);
      const f=playersSeen[0]?.fields,q=(x:number)=>dequantizePos(quantizePos(x));
      if(!people||pkt.op!==PacketOp.FULL||pkt.tick!==tick||pkt.removed.length!==0||
        roomsSeen.length!==1||roomsSeen[0].id!==rr.id||playersSeen.length!==1||playersSeen[0].id!==actor||
        f?.x!==q(pose.x)||f?.y!==q(pose.y)||f?.z!==q(pose.z))return null;
      const peopleKey=JSON.stringify(people),journal=chapter.actions.readOwn(s);
      const chapterRead=journal.status==='own-orchard-first-milestones'&&journal.visit===visit?journal:null;
      const current=()=>{
        try{
          const v=w.vitalsOf(actor);
          return !retired&&!placing&&!transferring&&!draining&&!arrivalUnconfirmed&&canWrite()&&
            readOrchardSaveHold?.()===false&&chapterPin!.current(false)&&dawnCreekTransactionState(db)==='idle'&&
            ownsChapterEdition()&&ownsInstallation('ready')&&db.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&
            db.get('SELECT total_changes() AS observed',[])?.observed===changes&&orchardChapter===chapter&&
            chapterScope===scopeAt&&runtime(orchard)===rr&&sim(orchard)===w&&rr.status===RoomStatus.OPEN&&
            rr.db===store&&rr.worldSaveHost===w&&rr.id===scopeAt.roomId&&w.roomId===scopeAt.roomId&&
            SqliteDb.prototype.connection.call(store)===db&&rr.state===state&&state.meta.tick===tick&&w.frame===frame&&
            w.physics===physics&&w.grid===grid&&w.fluid===fluid&&rr.members.size===1&&w.playerCount===1&&
            rr.members.get(actor)===member&&member.connected&&rr.playerState(actor)===player&&bodies.get(actor)===known&&
            known.body===body&&known.visit===visit&&known.region===orchard&&physics.bodies.get(actor)===body&&
            body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&body.radius===RADIUS_PLAYER&&body.vz===velocity&&
            body.state===mode&&w.bodyStateOf(actor)===worldMode&&body.carriedBy===carried&&body.carrying===carrying&&
            v?.hp===hp&&v?.downed===false&&dryPose()===settledDry&&native()&&durable()&&writer()&&captured.current()&&
            JSON.stringify(readPeople())===peopleKey&&sameBytes(rr.snapshotFor(actor),bytes)&&
            chapterPin!.current(false)&&dawnCreekTransactionState(db)==='idle'&&
            db.get('SELECT total_changes() AS observed',[])?.observed===changes&&
            db.get('PRAGMA main.data_version',[])?.data_version===dataVersion;
        }catch{return false;}
      };
      if(!current())return null;
      // Last original external seat/provider verification; the remainder is a
      // wholly local native read proof, not another owner callback or write.
      const last=seat(s);
      if(last?.actorId!==actor||last.visit!==visit||last.region!==orchard||!current())return null;
      return Object.freeze({view:Object.freeze({status:'own-original-orchard-high-bank-observation' as const,
        scope:scopeAt,actorId:actor,visit,position:pose,settledOriginalDryFoot:settledDry,frame,tick,
        width:captured.width,height:captured.height,side:captured.side,pages:captured.pages,
        axes:captured.reading,full:Object.freeze(Array.from(bytes)),residents:people,ownFirstMilestones:chapterRead,
        ownTraversalProved:false as const,publicEntry:false as const,readOnly:true as const}),current});
    }catch{return null;}
  }
  /** One descriptive page for the expressly selected original local-K
   * edition. Known refs come only from this trusted in-process controller's
   * prior actions; no query discovers a request number, and no write follows
   * a missing, refused, cold-only or uncertain read. */
  function readOwnOrchardLocalStageChain(s:S,input:unknown=undefined){
    try{
      if(localK===null||!high||!orchardChapter||!terraces||!mills||!wheat||!production||!custody||!drySeal)return null;
      type RefName='j'|'west'|'east'|'k';
      const names:readonly RefName[]=['j','west','east','k'];
      const parsed:Partial<Record<RefName,string>>={};
      if(input!==undefined){
        if(input===null||typeof input!=='object'||
           (Object.getPrototypeOf(input)!==Object.prototype&&Object.getPrototypeOf(input)!==null))return null;
        for(const name of Reflect.ownKeys(input)){
          if(typeof name!=='string'||!names.includes(name as RefName))return null;
          const descriptor=Object.getOwnPropertyDescriptor(input,name),v=descriptor?.value;
          if(!descriptor||!Object.hasOwn(descriptor,'value')||typeof v!=='string'||
             /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(v)?.[0]!==v)return null;
          parsed[name as RefName]=v;
        }
      }
      const refs=Object.freeze(parsed),jActions=wheat.actions.crops.grainReservation;
      if(!jActions)return null;
      requireOrchardChapterIdle();
      const source=readOwnOrchardHighBankRoutes(s);
      if(!source||!source.current())return null;
      const scene=source.view,chapter=scene.ownFirstMilestones,visit=scene.visit,actorId=scene.actorId;
      const {world:w,room}=high,prod=production,kActions=custody.actions,sealActions=drySeal.actions;
      const stamp=()=>{
        if(!hasOriginalNodeSqliteAdapter(db)||dawnCreekTransactionState(db)!=='idle'||
           readOriginalNodeSqliteNativeTransactionActive(db)!==false)return null;
        const version=db.get('PRAGMA main.data_version',[])?.data_version,
          schema=db.get('PRAGMA main.schema_version',[])?.schema_version,
          changes=db.get('SELECT total_changes() AS n',[])?.n;
        return [version,schema,changes,w.frame,room.state.meta.tick].every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)&&
          dawnCreekTransactionState(db)==='idle'&&readOriginalNodeSqliteNativeTransactionActive(db)===false?
          JSON.stringify([version,schema,changes,w.frame,room.state.meta.tick]):null;
      };
      const before=stamp();
      if(before===null||!source.current())return null;
      type ReadState='not-provided'|'read-available'|'verified-reserved'|'verified-released'|
        'verified-not-recorded'|'unknown'|'unavailable'|'read-denied'|'cold-history-only';
      const failed=(r:Readonly<{status:string;reason?:string}>):ReadState=>{
        if(r.status!=='denied'||typeof r.reason!=='string')return 'unknown';
        return r.reason.includes('unconfirmed')?'unknown':
          r.reason.includes('unavailable')?'unavailable':'read-denied';
      };
      const t=terraces.actions.read(s),m=mills.actions.read(s);
      const currentTerraces=t.status==='own-terrace-readings'&&t.visit===visit?
        Object.freeze({read:'read-available' as const,dryRecorded:t.dry!==null,
          floodRecorded:t.flood!==null,samplesStillAgree:t.compared}):
        Object.freeze({read:failed(t)});
      const currentTrials=m.status==='own-brake-trials'&&m.visit===visit?
        Object.freeze({read:'read-available' as const,westRecorded:m.west!==null,
          eastRecorded:m.east!==null,bothCurrentBrakes:m.bothTested}):
        Object.freeze({read:failed(m)});
      const j=refs.j===undefined?null:jActions.lookup(s,refs.j);
      const jOwn=j?.status==='own-orchard-j-reservation'&&j.visit===visit&&j.request===refs.j&&j.frame<=scene.frame?j:null;
      const jRead:ReadState=j===null?'not-provided':jOwn!==null?
        jOwn.state==='reserved'?'verified-reserved':'verified-released':failed(j);
      // Match only the five descriptors already disclosed by the explicit
      // original lookup; do not discover its hidden initial bag digest.
      const jStock=jOwn===null?undefined:Object.freeze([...jOwn.west,...jOwn.east,jOwn.seed]
        .map(g=>JSON.stringify([g.issue,g.ordinal,g.pickupRequest,g.plant,g.visit])));
      function paid(side:'west'|'east',request:string|undefined):Readonly<{read:ReadState;frame?:number}>{
        if(request===undefined||refs.j===undefined)return {read:'not-provided'};
        const r=prod.readOwn(s,request),scale=(side==='west'?ORCHARD_SITES.westScale:ORCHARD_SITES.eastScale).at;
        const row=r.status==='own-orchard-mill-cold-only'?r.receipt:r.status==='own-orchard-mill-scale-receipt'?r:null;
        if(!row)return {read:failed(r)};
        if(row.visit!==visit||row.request!==request||row.j!==refs.j||row.side!==side||
           row.itemId!==163||row.produced!==1||row.scale[0]!==scale[0]||row.scale[1]!==scale[1]||row.frame>scene.frame)
          return {read:'unknown'};
        return r.status==='own-orchard-mill-cold-only'?{read:'cold-history-only'}:{read:'read-available',frame:row.frame};
      }
      const west=paid('west',refs.west),east=paid('east',refs.east);
      // Current filed steps remain the journal's own evidence; a released J
      // may have been refiled. A different old receipt or its frame is not
      // the currently filed reference, even at the same mill this visit.
      const filed=chapter===null?null:orchardChapter.compareOwnLocalKDisplayRefs(s,{
        ...(refs.j===undefined?{}:{j:refs.j}),...(refs.west===undefined?{}:{west:refs.west}),...(refs.east===undefined?{}:{east:refs.east}),
        ...(jOwn===null||jStock===undefined?{}:{jFrame:jOwn.frame,jStock}),...(west.frame===undefined?{}:{westFrame:west.frame}),
        ...(east.frame===undefined?{}:{eastFrame:east.frame})});
      if(filed!==null&&(filed.visit!==visit||filed.steps!==chapter?.thisVisit.length))return null;
      const k=refs.k===undefined?null:runPersonalLocalK(s,'custody',()=>kActions.readOwn(s,refs.k));
      const kRow=k?.status==='own-orchard-k-cold-only'?k.receipt:k?.status==='own-orchard-k-receipt'?k:null;
      const ownK=kRow!==null&&kRow.visit===visit&&kRow.request===refs.k&&
        (refs.j===undefined||kRow.j===refs.j)&&kRow.custody==='held-at-k'&&kRow.itemId===163&&kRow.count===2&&
        kRow.desk[0]===ORCHARD_SITES.ferryLedger.at[0]&&kRow.desk[1]===ORCHARD_SITES.ferryLedger.at[1];
      const kOwn=ownK&&k?.status==='own-orchard-k-receipt'?k:null;
      const kRead:ReadState=k===null?'not-provided':kOwn!==null?'read-available':
        ownK&&k.status==='own-orchard-k-cold-only'?'cold-history-only':failed(k);
      // The old seal reader alone can confirm absence at this exact live K.
      // Off-site, denied or missing custody is never "not sealed".
      const seal=kOwn!==null&&refs.k!==undefined?runPersonalLocalK(s,'seal',()=>sealActions.readOwn(s,refs.k)):null;
      const sealRead:ReadState=refs.k===undefined?'not-provided':seal===null?'unknown':
        seal.status==='own-original-k-dry-seal-read'&&seal.originalK===refs.k&&seal.scope==='local-record-only'&&
          seal.sealedLots===2&&seal.frame<=scene.frame?'read-available':
        seal.status==='own-original-k-dry-seal-not-recorded'&&seal.originalK===refs.k&&
          seal.scope==='local-record-only'?'verified-not-recorded':failed(seal);
      const hasSealHistory=sealRead==='read-available'||sealRead==='verified-not-recorded';
      function current(){
        try{
          const seatNow=seat(s);
          if(!seatNow||seatNow.actorId!==actorId||seatNow.region!==orchard||seatNow.visit!==visit||
             !authority.hasOwnCharacter(actorId))return false;
          if(hasSealHistory&&authority.maySealOriginalOrchardK?.(s,Object.freeze({...seatNow}))!==true)return false;
          const last=seat(s);
          return last?.actorId===actorId&&last.region===orchard&&last.visit===visit&&
            source?.current()===true&&stamp()===before;
        }catch{return false;}
      }
      if(!current())return null;
      const localEvidenceMatched=chapter?.thisVisit.length===4&&filed?.j==='matched-current-filed'&&
        filed?.pair==='matched-current-filed'&&(jRead==='verified-reserved'||jRead==='verified-released')&&
        west.read==='read-available'&&east.read==='read-available'&&kOwn!==null&&kOwn.j===refs.j&&sealRead==='read-available';
      // Ordered original site references for the private controller's page.
      // Neither this list, a dry map nor a historical row permits an action.
      const stepFiled=(i:1|2|3|4)=>chapter===null?'unknown' as const:
        chapter.thisVisit.length>=i?'filed-this-visit' as const:'not-filed-this-visit' as const;
      const localStops=Object.freeze([
        Object.freeze({stage:'arrival' as const,referenceFeet:Object.freeze([ORCHARD_NODES.gate]),journal:stepFiled(1)}),
        Object.freeze({stage:'terrace-observation' as const,referenceFeet:Object.freeze([ORCHARD_NODES.drying,ORCHARD_NODES.floodedEdge]),read:currentTerraces.read}),
        Object.freeze({stage:'two-brake-survey' as const,referenceFeet:Object.freeze([ORCHARD_NODES.west,ORCHARD_NODES.east]),journal:stepFiled(2),read:currentTrials.read}),
        Object.freeze({stage:'five-grain-reservation' as const,referenceFeet:Object.freeze([ORCHARD_NODES.farm]),journal:stepFiled(3),read:jRead}),
        Object.freeze({stage:'two-paid-mills' as const,referenceFeet:Object.freeze([ORCHARD_NODES.west,ORCHARD_NODES.east]),journal:stepFiled(4),west:west.read,east:east.read}),
        Object.freeze({stage:'local-custody' as const,referenceFeet:Object.freeze([ORCHARD_NODES.ferry]),read:kRead}),
        Object.freeze({stage:'local-dry-seal' as const,referenceFeet:Object.freeze([ORCHARD_NODES.ferry]),read:sealRead}),
      ]);
      return Object.freeze({view:Object.freeze({status:'own-original-orchard-local-stage-reading' as const,
        scene,milestones:chapter,currentTerraces,currentTrials,localStops,
        // The existing map's resident wire positions may be cached/drawn.
        // Only original work roots can establish a current role or attendance.
        residentDisplayScope:'passive-reference-current-unverified' as const,residentAttendanceProved:false as const,
        originalRefs:Object.freeze({filedJ:filed?.j??'unknown',filedMillPair:filed?.pair??'unknown',
          j:jRead,westMill:west.read,eastMill:east.read,localK:kRead,drySeal:sealRead}),
        nextThisVisit:chapter?.nextThisVisit??null,localEvidence:!localEvidenceMatched?'unconfirmed-local-evidence' as const:
          jRead==='verified-reserved'?'matched-disclosed-local-only' as const:'matched-historical-disclosed-local-only' as const,
        // The public shape of the existing private K receipt omits its
        // stored paid-pair/units/hash fields. Never attest that hidden join.
        localEvidenceScope:'disclosed-same-visit-original-records-only' as const,
        hiddenKPairCorrespondenceProved:false as const,currentStockProved:false as const,actionAuthorityProved:false as const,
        publicEntry:false as const,formalChapterComplete:false as const,transportProved:false as const,readOnly:true as const}),current});
    }catch{return null;}
  }
  const orchardChapterIdle=()=>!dedicatedAuthorIngress||dawnCreekTransactionState(db)==='idle';
  function requireOrchardChapterIdle(){
    if(!orchardChapterIdle()||(localK!==null&&kDrySealInvoking))throw Error(chapterEdition!==null?
      'Private Orchard chapter ingress needs a known idle original root':'Original Creek author action needs a known idle root');
  }
  function orchardChapterActionView<T extends object>(view:T):T{
    if(!dedicatedAuthorIngress)return view;
    const entries=Object.entries(view).map(([name,value])=>{
      if(typeof value==='function')return [name,(...args:unknown[])=>{
        requireOrchardChapterIdle();
        const result=Reflect.apply(value,view,args);
        requireOrchardChapterIdle();
        return result;
      }] as const;
      return [name,typeof value==='object'&&value!==null?orchardChapterActionView(value):value] as const;
    });
    return Object.freeze(Object.fromEntries(entries)) as T;
  }
  /** Only the newly selected first WEST Creek facade is own-journal
   * read-only. The old typed functions have heterogeneous result types:
   * deny unsupported calls before execution, rather than return a value
   * which an old direct caller could mistake for successful work. */
  function selectedWestCreekActionView<T extends object>(view:T):T{
    const previous=orchardChapterActionView(view);
    if(formal?.westFirst!==true)return previous;
    const blocked=()=>{throw Error('Selected original first WEST Creek is read-only');};
    const closedView=(node:object,root:boolean):object=>Object.freeze(Object.fromEntries(Object.entries(node).map(([name,value])=>{
      if(root&&name==='read'&&typeof value==='function')return [name,value];
      return [name,typeof value==='function'?blocked:
        typeof value==='object'&&value!==null?closedView(value,false):undefined];
    })));
    return closedView(previous,true) as T;
  }
  /** The separately owner-selected first Creek visit may perform only its
   * two old native observations. The existing root Creek facade stays
   * read-only; neither a mark nor its receipt is a new writer capability. */
  type FirstWestObservationReply=Readonly<{status:OriginalWestObservationStatus;
    readback?:()=>Readonly<{status:OriginalWestObservationStatus}>}>;
  let firstWestObservationInvoking=false,firstWestObservationHeld:object|null=null,firstWestObservationLatest:object|null=null;
  const firstWestObservationBlocked=()=>selectedD2Blocked()||formal?.westObserve===true&&
    (firstWestObservationInvoking||firstWestObservationHeld!==null);
  const firstWestObservationStatus=(status:OriginalWestObservationStatus)=>Object.freeze({status});
  function observeOriginalFormalCreekFirstOwn(s:S,mark:OriginalWestObservationMark):FirstWestObservationReply {
    const result=firstWestObservationStatus;
    if(formal?.westFirst!==true||formal.westObserve!==true||(mark!=='downstream'&&mark!=='intake'))return result('denied');
    if(selectedD2Blocked()||firstWestObservationHeld!==null||firstWestObservationInvoking)return result('held');
    if(selectedD2&&!isActualOriginalD2ConnectionObservation(authority,db,s,ownerId,mark,false))return result('denied');
    firstWestObservationInvoking=true;
    let attempted:Readonly<{hold:object;reply:FirstWestObservationReply}>|null=null;
    try{
      const a=crew(s);
      if(!a||a.visit!==1||!firstWestScope(a.actorId)||dawnCreekTransactionState(db)!=='idle')return result('denied');
      const actor=a.actorId,b=bodies.get(actor),member=rt.members.get(actor),state=rt.state,
        physics=world.physics,grid=world.grid,fluid=world.fluid;
      if(!b||b.region!==creek||b.visit!==1||!member?.connected||member.userId!==actor||
          physics.bodies.get(actor)!==b.body)return result('denied');
      const history=firstWestHistory(actor,creek,1),generation=rt.pinNativeCreekWitnessActor(roomDb,world,actor),
        writer=writers.pinCreekWitnessWriter(actor,1),file=pinOriginalCreekWitnessFile(db);
      if(!history||!generation||!writer||!file)return result('denied');
      const current=()=>{
        try{
          const seatNow=crew(s);
          return formal?.westObserve===true&&seatNow?.actorId===actor&&seatNow.visit===1&&firstWestScope(actor)&&
            dawnCreekTransactionState(db)==='idle'&&!retired&&!arrivalUnconfirmed&&!placing&&!transferring&&!draining&&
            canWrite()&&rt.status===RoomStatus.OPEN&&rt.state===state&&rt.members.get(actor)===member&&member.connected&&
            world.physics===physics&&world.grid===grid&&world.fluid===fluid&&bodies.get(actor)===b&&
            physics.bodies.get(actor)===b.body&&generation()&&history()&&writer(false)&&file(false)&&
            exactCreekWitnessInstallation()&&dawnCreekTransactionState(db)==='idle';
        }catch{return false;}
      };
      // A current owner callback must not silently alter a row after the
      // pure native reader. Guard the whole caller tail, not just that reader.
      const stamp=()=>{
        try{
          if(dawnCreekTransactionState(db)!=='idle'||db.isTransactionActive?.()!==false||
              readOriginalNodeSqliteNativeTransactionActive(db)!==false)return null;
          const data=db.get('PRAGMA main.data_version',[])?.data_version,
            schema=db.get('PRAGMA main.schema_version',[])?.schema_version,
            changes=db.get('SELECT total_changes() AS total_changes',[])?.total_changes;
          if(![data,schema,changes].every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)||
              dawnCreekTransactionState(db)!=='idle'||readOriginalNodeSqliteNativeTransactionActive(db)!==false)return null;
          return JSON.stringify([data,schema,changes]);
        }catch{return null;}
      };
      const readReceipt=(lastPure?:()=>boolean)=>{
        if(!current())return null;
        const before=stamp();
        if(before===null)return null;
        const receipt=bridge.creek.readOwnCommittedEarlyObservation(s,mark);
        return receipt!==null&&current()&&(!lastPure||lastPure())&&stamp()===before?
          Object.freeze({receipt,stamp:before}):null;
      };
      const priorRead=readReceipt(),prior=priorRead?.receipt;
      if(!prior)return result('denied');
      const sameSample=(x:readonly[number,number],y:readonly[number,number])=>x[0]===y[0]&&x[1]===y[1];
      if(prior.status==='recorded'){
        // No new native observation is invoked for an already saved mark.
        const identity=Object.freeze({});firstWestObservationLatest=identity;
        const readback=()=>{
          if(firstWestObservationLatest!==identity)return result('held');
          const record=readReceipt()?.receipt;
          if(record?.status!=='recorded'||!sameSample(record.sample,prior.sample)){
            firstWestObservationHeld=identity;return result('held');
          }
          if(firstWestObservationHeld===identity)firstWestObservationHeld=null;
          return result('already-recorded');
        };
        return Object.freeze({status:'already-recorded' as const,readback});
      }
      const operation=Object.freeze({kind:'observe' as const,mark}),pin=pinOwnEarlyChapterAction(s,actor,operation),
        sample=pin?.sample;
      const site=mark==='downstream'?CREEK_BAY_GRAYBOX.nodes.find(n=>n.id==='fork-bay'&&n.domain==='public')?.at:
        CREEK_BAY_GRAYBOX.water.inlet.at;
      const radius=mark==='downstream'?2.5:3;
      if(!pin||pin.visit!==1||!sample||!site||!sample.every(n=>Number.isSafeInteger(n)&&n>=0)||
          (mark==='intake'&&sample[0]<=0)||Math.hypot(pin.position.x-site[0]-.5,pin.position.y-site[1]-.5)>radius||
          !pin.current(false)||!current())return result('denied');
      // Ensure this same old source is still absent at the actual preflight.
      // The bridge then receives the original same native pin in the old
      // observation transaction, even if a synchronous host callback intervenes.
      const preflight=readReceipt(()=>pin.current(false));
      if(preflight?.receipt.status!=='absent')return result('denied');
      const expected=Object.freeze([sample[0],sample[1]] as const),attempt=Object.freeze({session:s,actor,mark,pin,
        current:()=>current()&&stamp()===preflight.stamp});
      let known:'recorded'|'not-recorded'|null=null;
      const hold=Object.freeze({}),readback=()=>{
        if(firstWestObservationLatest!==hold)return result('held');
        const record=readReceipt()?.receipt;
        const status:OriginalWestObservationStatus=record?.status==='absent'?'not-recorded':
          record?.status==='recorded'&&sameSample(record.sample,expected)?'recorded':'held';
        // Once this exact attempted request has a definite native result,
        // a later conflicting row never reinterprets it as the opposite.
        if(status==='held'||known!==null&&known!==status){firstWestObservationHeld=hold;return result('held');}
        known=status;
        if(firstWestObservationHeld===hold)firstWestObservationHeld=null;
        return result(status);
      };
      const heldReply=Object.freeze({status:'held' as const,readback});
      attempted=Object.freeze({hold,reply:heldReply});firstWestObservationLatest=hold;
      firstWestObservationAttempt=attempt;
      if(selectedD2)actualOriginalD2Observations.set(db,Object.freeze({session:s,actor,mark,current:(active:boolean)=>{
        try {
          return firstWestObservationAttempt===attempt&&firstWestObservationInvoking&&!selectedD2Blocked()&&
            isActualOriginalD2ConnectionObservation(authority,db,s,actor,mark,active)&&ownD2Header(actor,active)&&pin.current(active)&&
            (active||(crew(s)?.actorId===actor&&crew(s)?.visit===1&&authority.currentSessionOf(actor)===s))&&
            pin.current(active)&&ownD2Header(actor,active)&&isActualOriginalD2ConnectionObservation(authority,db,s,actor,mark,active);
        }catch{return false;}
      }}));
      let accepted=false;
      try{
        const observed=bridge.creek.observe(s,mark);
        accepted=observed.status==='own-creek-journal'&&
          (mark==='downstream'?observed.conditions.downstreamSeen:observed.conditions.intakeSeen);
      }catch{/* A thrown old write is not a refusal, leave the exact receipt to readback. */}
      finally{if(selectedD2)actualOriginalD2Observations.delete(db);firstWestObservationAttempt=null;}
      const read=readback();
      if(read.status==='not-recorded'||(read.status==='recorded'&&accepted))
        return Object.freeze({status:read.status,readback});
      firstWestObservationHeld=hold;
      return heldReply;
    }catch{
      if(attempted===null)return result('denied');
      firstWestObservationHeld=attempted.hold;return attempted.reply;
    }
    finally{firstWestObservationAttempt=null;firstWestObservationInvoking=false;}
  }
  function crossOwnCore(s:S,request:unknown,firstWest:boolean){
      if(placing||transferring||kDrySealInvoking||windLoop?.blocked()||southLoop?.blocked())return deny('transfer-in-progress');
      const hold=bridge.unconfirmedCrossing();
      if(hold!==null)return hold;
      if(dawnCreekTransactionState(db)!=='idle')return deny('crossing-needs-own-transaction');
      const a=seat(s);
      if(!a||a.region===kiln||!key(request)||authority.currentSessionOf(a.actorId)!==s)return deny('no-current-crossing-request');
      const westHistory=firstWest?firstWestHistory(a.actorId,a.region,a.visit):null;
      if(firstWest&&westHistory===null)return deny('no-original-first-west-visit');
      const replay=bridge.replayOwn(s,request);
      if(replay)return replay;
      // The selected fresh outbound must already own the strict original
      // historical bookmark. Keep old replay and inbound/return unchanged.
      if(firstWest&&a.region===dawn&&a.visit===0&&
          opening.readOriginalWestRoundTripBookmark(s)?.stage!=='original-bookmark-recorded')
        return deny('need-original-own-west-bookmark');
      const p=sim(a.region).playerPosition(a.actorId),pair=p?gateAt(a.region,p):null;
      if(!pair||!areas.includes(pair.target.area))return deny('need-actual-threshold');
      const {source,target}=pair;
      if(firstWest&&!((a.region===dawn&&a.visit===0&&target.area===creek)||
          (a.region===creek&&a.visit===1&&target.area===dawn)))return deny('no-next-first-west-passage');
      if((source.area===orchard||target.area===orchard)&&
          !banksClear(a.actorId,source.area===orchard&&target.area===creek))
        return deny('north-banks-unavailable');
      if(!stand(source.area,source.version,source.crossing,a.actorId)||!stand(target.area,target.version,target.crossing,a.actorId))
        return deny('need-actual-threshold');
      if(firstWest&&((target.area!==dawn&&target.area!==creek)||!westRealDryCell(target.area,target.crossing[0],target.crossing[1])))
        return deny('need-dry-first-west-target');
      // This original return rule is about the postal custody, not a
      // completed chapter. On the newly selected D2 file, absent/unknown
      // native authority cannot be mistaken for a free consignment.
      const d2Mail=selectedD2&&a.region===creek?post?.pinOriginalD2DepartureMail?.(a.actorId):null;
      if(selectedD2&&a.region===creek){
        if(!d2Mail||!d2Mail.current(false))return deny('store-unavailable');
        if(d2Mail.kind==='held')return deny('return-or-receive-your-sealed-mail');
      }else if(a.region===creek&&post?.holdsMail(a.actorId))return deny('return-or-receive-your-sealed-mail');
      // Both Room instances use the bridge's actual SQL connection. Do not run
      // the source save inside an unrelated transaction and treat its return as a commit.
      if(dawnCreekTransactionState(db)!=='idle')return deny('crossing-needs-own-transaction');
      const original=bodies.get(a.actorId);
      if(!original)return deny('missing-source-body');
      const passage:Passage={actor:a.actorId,region:a.region,visit:a.visit,to:target.area,request,sourceBody:original.body,
        ...(d2Mail?{westD2MailCurrent:d2Mail.current}:{})};
      if(!atSource(passage))return deny('need-living-source-member');
      if(firstWest){
        const current=pinFreshWestFoot(passage);
        if(current===null||westHistory===null||!westHistory())return deny('need-settled-first-west-foot');
        passage.westSourceCurrent=current;
        passage.westHistoryBeforeTransfer=()=>westHistory.beforeTransfer(request);
      }
      transferring={actor:passage.actor,region:passage.region,visit:passage.visit,to:passage.to,passage,
        stillCurrent:()=>authority.currentSessionOf(passage.actor)===s&&
          authority.hasOwnCharacter(passage.actor)&&validSave()};
      try {
        if(!runtime(a.region).saveWorldNow('manual'))return deny('save-before-crossing-required');
        if(firstWest&&(!atFreshSource(passage)||!westHistory?.()))return deny('changed-first-west-source');
        if(!arrivalClear(target.area,target.crossing,a.actorId))return deny('arrival-occupied');
        const current=seat(s);
        if(!current||current.actorId!==a.actorId||current.region!==a.region||current.visit!==a.visit||
            (current.region===creek&&!selectedD2&&post?.holdsMail(current.actorId)))
          return deny('changed-crossing-seat');
        if(selectedD2&&current.region===creek&&(!passage.westD2MailCurrent||!passage.westD2MailCurrent(false)))
          return deny('store-unavailable');
        if(firstWest&&(!atFreshSource(passage)||!westHistory?.()))return deny('changed-first-west-source');
        const result=bridge.crossOwn(s,request,orchardEntryHold(passage));
        if(result.status==='crossing-commit-unconfirmed'){
          pending=passage;
          return result;
        }
        if(!passage.release&&result.status!=='crossed')return result;
        return settlePassage(passage);
      } finally {
        releaseSource=undefined;
        transferring=null;
      }
    }
  if(selectedD2){
    if(!formal||!post||post.active()!==true||!isOriginalFormalD2NativeRaw(db))
      throw Error('Original selected D2 requires its existing registered native post');
    const originalPost=post,chapter=bridge.creek;
    ownD2Driver=bindOriginalCreekOwnD2Driver<S>(db,{
      pinSelection:s=>pinOwnD2Selected(s,ownerId),
      pinAction:(s,action)=>pinOwnD2Action(s,ownerId,action),
      pinAppliedWater:pinOwnD2AppliedWater,
      livePublicRevision:liveOwnD2PublicRevision,
      chapter:{
        readOriginalOwnD2:s=>chapter.readOriginalOwnD2(s),
        acceptOriginalOwnD2:s=>chapter.acceptOriginalOwnD2(s),
        prepareOriginalOwnD2:(s,seq)=>chapter.prepareOriginalOwnD2(s,seq),
        workOriginalOwnD2:(s,request)=>chapter.workOriginalOwnD2(s,request),
        witnessOriginalOwnD2:s=>chapter.witnessOriginalOwnD2(s),
      },
      postPickup:s=>runSelectedD2Native(s,'post-pickup',()=>originalPost.actions.pickup(s)),
      postStamp:s=>runSelectedD2Native(s,'post-stamp',()=>originalPost.actions.stamp(s)),
      postReceive:s=>runSelectedD2Native(s,'post-receive',()=>originalPost.actions.receive(s)),
      postReturn:(s,seq)=>runSelectedD2Native(s,'post-return-unused',()=>originalPost.actions.return(s,seq)),
      openWater:(s,requestId)=>runSelectedD2Native(s,'post-open-sluice',()=>{
        if(requestId!==('d2-own:'+selectedD2Command?.ref))return undefined;
        return repair.actions.openCourierSluice(s,{requestId,expectedPublicRevision:0});
      }),
    });
  }
  function readOriginalFormalCreekOwnD2(s:S){
    try{
      if(!selectedD2||!ownD2Driver||selectedD2Command!==null||firstWestObservationInvoking||firstWestObservationHeld!==null)return null;
      const read=ownD2Driver.read(s);
      return read!==null&&selectedD2NativeHeld!==null?Object.freeze({...read,offers:Object.freeze([])}):read;
    }catch{return null;}
  }
  const d2HeldAnswer=()=>Object.freeze({status:'held' as const});
  function resolveOwnD2NativeHold(s:S,action:OriginalCreekD2Action,ref:string,out:CreekOwnD2NativeAnswer){
    const held=selectedD2NativeHeld;
    // A native uncertain water publish cannot be cleared by a mere SQL row,
    // not-run report or subsequent unrelated read. The exact original
    // post-publication U image plus the driver's confirmed same journal is
    // the only selected warm recovery. No repeat water operation.
    if(held&&held.session===s&&held.action===action&&held.ref===ref&&action==='post-open-sluice'&&
       (out.status==='committed'||out.status==='historical')){
      const image=pinOwnD2AppliedWater(s,'d2-own:'+ref);
      if(image?.current(false)===true&&selectedD2NativeHeld===held)selectedD2NativeHeld=null;
    }
    return out;
  }
  function runOriginalFormalCreekOwnD2(s:S,action:OriginalCreekD2Action,ref:string,kind:'act'|'settle'):CreekOwnD2NativeReply{
    if(!selectedD2||!ownD2Driver||selectedD2Command!==null||!originalCreekD2Action(action)||!(/^[0-9a-f]{32}$/).test(ref)||
       firstWestObservationInvoking||firstWestObservationHeld!==null)return d2HeldAnswer();
    const held=selectedD2NativeHeld;
    if(held&&(kind==='act'||held.session!==s||held.action!==action||held.ref!==ref))return d2HeldAnswer();
    const carrier=(inside:boolean)=>isActualOriginalD2ConnectionInvocation(authority,db,s,ownerId,action,ref,kind,inside);
    try{
      if(!carrier(false))return d2HeldAnswer();
      const identity=pinOwnD2Selected(s,ownerId),actionPin=pinOwnD2Action(s,ownerId,action);
      if(!identity||!identity.current(false))return d2HeldAnswer();
      const original=bridge.creek.readOriginalOwnD2(s);
      const needsPost=kind==='act'&&(action==='post-pickup'||action==='post-stamp'||action==='post-receive'||action==='post-open-sluice'),
        needsWater=kind==='act'&&(action==='post-receive'||action==='post-open-sluice');
      const postApproved=needsPost&&authority.mayInstallFormalPost?.()===true;
      const waterApproved=needsWater&&authority.mayOperateCourierSluice?.(identity.actor)===true;
      if(!carrier(false)||!identity.current(false)||actionPin!==null&&(!actionPin.current(false)||actionPin.identity.body!==identity.body||
          actionPin.identity.member!==identity.member||actionPin.identity.frame!==identity.frame||actionPin.identity.tick!==identity.tick)||
          !carrier(false))return d2HeldAnswer();
      const command:D2Command=Object.freeze({kind,session:s,actor:identity.actor,action,ref,identity,actionPin,
        courierAccepted:original?.actor===identity.actor&&original.visit===1&&original.accepted===true,
        postApproved,waterApproved});
      selectedD2Command=command;
      actualOriginalD2Invocations.set(db,Object.freeze({session:s,actor:command.actor,action,kind,ref,
        current:(inside:boolean)=>selectedD2Command===command&&selectedD2NativeCall===null&&
          carrier(inside)&&command.identity.current(inside)&&carrier(inside)}));
      let result:CreekOwnD2NativeReply;
      try{result=kind==='act'?ownD2Driver.act(s,action,ref):ownD2Driver.settle(s,action,ref);}
      finally{actualOriginalD2Invocations.delete(db);selectedD2Command=null;}
      const out=resolveOwnD2NativeHold(s,action,ref,result);
      const known=selectedD2NativeHeld!==null&&out.status!=='held'?d2HeldAnswer():out;
      const readback=result.readback;
      return Object.freeze({...known,...(readback?{readback:()=>{
        if(selectedD2Command!==null)return d2HeldAnswer();
        try{
          const value=resolveOwnD2NativeHold(s,action,ref,readback());
          return selectedD2NativeHeld!==null&&value.status!=='held'?d2HeldAnswer():value;
        }catch{return d2HeldAnswer();}
      }}:{})});
    }catch{return d2HeldAnswer();}
  }
  return Object.freeze({
    normalEntry:false as const,
    ...(formal===null?{}:{claimOriginalFormalFirstDawnAwaitingClose(result:object,j:J,actor:string){
      const receipt=originalFirstDawnAwaitingClose.get(result);
      if(!receipt||receipt.admission!==j||receipt.actor!==actor||actor!==formal?.owner.ownerId)return false;
      originalFirstDawnAwaitingClose.delete(result);
      return true;
    },readOriginalFormalInstallation(){
      try{
        if(retired||!originalFilePermitted()||!exactCreekWitnessInstallation()||
            closing[dawn]==='closed'||closing[creek]==='closed'||!originalFilePermitted())return null;
        return Object.freeze({raw:db,domain,installation,ownerId,dawnRoomId:roomId,creekRoomId});
      }catch{return null;}
    }}),
    /** A synchronous private proof for the already-bound original connection
     * adapter, not a raw write permit or a basis to open a room. No authority
     * callback can run after this method begins. */
    pinOriginalPublishedCharacterWriter(a:TrustedDawnCreekSeat,openedInstallation:string) {
      const {actorId:actor,region,visit}=a;
      if(!same(a,domain)||!key(actor)||!Number.isSafeInteger(visit)||visit<0||
          (region!==dawn&&region!==creek&&region!==orchard)||!areas.includes(region)||
          openedInstallation!==installation||chosen||authorPair||chapterEdition||southOpen||dawnPrivate||
          orchardFields||orchardMills||orchardResidents||orchardShifts||orchardGrainReservation||
          orchardFirstMill||orchardFirstK||orchardFirstKDrySeal||options.recoverCreekRouteIndex!==undefined)return null;
      try{
        if(!hasOriginalNodeSqliteAdapter(db))return null;
        const file=pinOriginalCreekWitnessFile(db);
        const versionAtRead=db.get('PRAGMA main.data_version',[])?.data_version;
        if(!file||typeof versionAtRead!=='number'||!Number.isSafeInteger(versionAtRead))return null;
        const room=runtime(region),world=sim(region),store=writers.adapters[region],
          local=bodies.get(actor),physics=world.physics,body=physics.bodies.get(actor);
        if(!local||local.region!==region||local.visit!==visit||!body||local.body!==body||
            SqliteDb.prototype.connection.call(store)!==db)return null;
        const native=room.pinOriginalDetachedLowlandsActor(store,world,actor);
        const durableVisit=bridge.pinOriginalPublishedVisit(actor,region,visit,version[region]);
        const exclusiveWriter=writers.pinOriginalPublishedWriter(actor,region,visit);
        if(!native||!durableVisit||!exclusiveWriter)return null;
        const current=()=>{
          try{
            return !retired&&!arrivalUnconfirmed&&!placing&&!transferring&&!draining&&canWrite()&&
              (formal===null||originalFilePermitted())&&
              // This is a precondition, not an assertion that reading a PRAGMA acquired a file lock.
              db.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&
              db.get('PRAGMA main.data_version',[])?.data_version===versionAtRead&&file(false)&&
              !db.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=? LIMIT 1',
                [privateRegional,privateRegional])&&exactCreekWitnessInstallation()&&
              runtime(region)===room&&sim(region)===world&&world.physics===physics&&
              SqliteDb.prototype.connection.call(store)===db&&
              bodies.get(actor)===local&&physics.bodies.get(actor)===body&&native()&&durableVisit()&&exclusiveWriter()&&
              file(false)&&db.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&
              db.get('PRAGMA main.data_version',[])?.data_version===versionAtRead;
          }catch{return false;}
        };
        function ownLiveState():OriginalOwnFormalStatusObservation|null {
          if(formal===null||(region!==dawn&&region!==creek)||!body||!current())return null;
          const originalRegion:OriginalOwnFormalRegion=region;
          const state=room.state,{grid,fluid}=world,frame=world.frame,tick=state.meta.tick;
          const pose=Object.freeze({x:body.x,y:body.y,z:body.z}),vitals=world.vitalsOf(actor);
          if(!Number.isSafeInteger(frame)||frame<0||!Number.isSafeInteger(tick)||tick<0||
              ![pose.x,pose.y,pose.z].every(Number.isFinite)||!vitals||
              !Number.isFinite(vitals.hp)||!Number.isFinite(vitals.maxHp)||vitals.maxHp<=0||
              vitals.hp<0||(vitals.hp===0)!==vitals.downed)return null;
          const hp=vitals.hp,maxHp=vitals.maxHp,downed=vitals.downed;
          const valid=()=>{
            try{
              const live=world.vitalsOf(actor);
              // current() is the original same-file/actor/visit/member generation
              // and writer pin. This tail adds the observed native world frame.
              return current()&&room.state===state&&world.grid===grid&&world.fluid===fluid&&
                world.frame===frame&&state.meta.tick===tick&&body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&
                live?.hp===hp&&live.maxHp===maxHp&&live.downed===downed&&current();
            }catch{return false;}
          };
          /** Only the same original first carrier. Every cell is current
           * native data, not the authored preview or a promise of movement. */
          function readOriginalWestRoundTripScene():OriginalWestRoundTripSceneObservation|null {
            if(!firstWestScope(actor)||(originalRegion===dawn?visit!==0&&visit!==2:visit!==1)||!valid())return null;
            const history=firstWestHistory(actor,originalRegion,visit),{width,height}=westPhysicalSize(originalRegion),
              threshold=originalRegion===dawn?originalWest.town:originalWest.creek;
            if(!history||version[originalRegion]!==threshold.version||world.sizeCells!==width||
                fluid.width!==width||fluid.height!==width||!world.terrainCollision||
                pose.x<0||pose.y<0||pose.x>=width||pose.y>=height)return null;
            const crossing=Object.freeze({x:threshold.crossing[0],y:threshold.crossing[1]});
            const back=originalRegion===dawn?originalWest.town.backToTown:originalWest.creek.backToCreek;
            const retreat=Object.freeze({x:back[0],y:back[1]});
            function board(){
              let terrain='';
              for(let y=0;y<height;y++)for(let x=0;x<width;x++){
                if(!grid.getChunk(Math.floor(x/CHUNK_W),Math.floor(y/CHUNK_W))){terrain+='u';continue;}
                const c=grid.fieldsAt(x,y),i=fluid.index(x,y),amount=fluid.amountAt(x,y);
                if(fluid.elev[i]!==c.elev||(originalRegion===creek&&fluid.base[i]!==c.base)||!Number.isFinite(amount)||amount<0){
                  terrain+='u';continue;
                }
                // Dawn did not project fluid base; classify from its
                // actual packed base plus actual dynamic water amount.
                const liquidBase=originalRegion===creek?fluid.kindAt(x,y)!==FluidKind.NONE:
                  c.base>=BaseFluid.SHALLOW_WATER&&c.base<=BaseFluid.CHOCO;
                terrain+=isSolidObj(c.obj)?'r':amount>0||liquidBase?'w':
                  c.obj!==0?'o':westRealDryCell(originalRegion,x,y)?'d':'u';
              }
              return terrain;
            }
            function canMoveNow(){
              // Intent eligibility, not a promise of a successful move.
              // The existing native MOVE owns stun, trap, knockback, AC and collision.
              // A temporary state must not strand the sole first-carrier UI.
              return !downed&&hp>0&&body!.id===actor&&body!.radius===RADIUS_PLAYER&&
                body!.carriedBy===null&&body!.carrying===null&&
                [body!.x,body!.y,body!.z,body!.vz].every(Number.isFinite);
            }
            function atWestNow(){
              return visit!==2&&canMoveNow()&&Math.floor(pose.x)===crossing.x&&Math.floor(pose.y)===crossing.y&&
                grid.fieldsAt(crossing.x,crossing.y).floor===2&&westRealDryCell(originalRegion,crossing.x,crossing.y)&&
                settledWestFoot(originalRegion,actor,body!);
            }
            const terrain=board(),canMove=canMoveNow(),atWest=atWestNow();
            const value:OriginalWestRoundTripScene=Object.freeze({region:originalRegion,
              mapRevision:threshold.version,visit:visit as 0|1|2,frame,tick,...pose,
              condition:downed?'downed':'alive',canMove,atWest,width,height,terrain,crossing,retreat});
            const current=()=>valid()&&history()&&firstWestScope(actor)&&canMoveNow()===canMove&&atWestNow()===atWest&&
              board()===terrain&&valid()&&history();
            return current()?Object.freeze({value,current}):null;
          }
          function readCreekMeterGuide():OriginalCreekMeterGuideObservation|null {
            if(originalRegion!==creek||visit!==1||version[creek]!==MAP||!valid())return null;
            // Just the original R07 bend and the near bank, not a water reading,
            // waypoint authority, whole-room corridor or minimum-witness check.
            const r07=CREEK_BAY_GRAYBOX.edges.find(e=>e.id==='R07');
            const target=CREEK_BAY_GRAYBOX.water.recipients[1];
            const path=[[58,49],[58,50],[58,51],[59,51],[60,51],[61,51]] as const;
            if(r07?.kind!=='road'||r07.from!=='post-office'||r07.to!=='nest-lookout'||r07.via.length!==2||
                r07.via[0]?.[0]!==58||r07.via[0]?.[1]!==49||r07.via[1]?.[0]!==58||r07.via[1]?.[1]!==51||
                target?.id!=='nursery'||target.at[0]!==61||target.at[1]!==48)return null;
            const dryFoot=(x:number,y:number)=>{
              const old=terrain.cells[y*side+x],live=grid.fieldsAt(x,y),i=fluid.index(x,y);
              return !!old&&old.elev===Elevation.GROUND&&old.base===BaseFluid.GRASS&&old.floor===2&&old.obj===0&&
                live.elev===old.elev&&live.base===old.base&&live.floor===old.floor&&live.obj===0&&
                canEnter(null,live,0)&&fluid.elev[i]===live.elev&&fluid.base[i]===live.base&&fluid.solid[i]===0&&
                fluid.amountAt(x,y)===0&&!grid.isSolidAt(x,y)&&!physics.isBlockedAt(x+.5,y+.5,RADIUS_PLAYER);
            };
            function readGuideState():OriginalCreekWorkingMeterGuideState {
              if(downed)return 'recover-first';
              if(!world.terrainCollision||!path.every(([x,y])=>dryFoot(x,y)))return 'reference-unconfirmed';
              if(body!.state!==BodyState.NORMAL||world.bodyStateOf(actor)!==BodyState.NORMAL||
                  body!.carriedBy!==null||body!.carrying!==null||body!.radius!==RADIUS_PLAYER||
                  pose.z!==0||body!.vz!==0)return 'steady-first';
              return Math.floor(pose.x)===61&&Math.floor(pose.y)===51&&
                !physics.isBlockedAt(pose.x,pose.y,RADIUS_PLAYER)?'at-reference-foot':'reference-route';
            }
            const observed=readGuideState();
            const sameGuide=()=>valid()&&readGuideState()===observed&&valid();
            return sameGuide()?Object.freeze({state:observed,current:sameGuide}):null;
          }
          return valid()?Object.freeze({value:Object.freeze({region:originalRegion,mapRevision:version[originalRegion],
            visit,frame,tick,pose,condition:downed?'downed' as const:'alive' as const}),current:valid,
            ...(originalRegion===creek?{readCreekMeterGuide}:{}),
            ...(firstWestScope(actor)?{readOriginalWestRoundTripScene}:{})}):null;
        }
        return current()?Object.freeze(Object.assign(current,{ownLiveState})):null;
      }catch{return null;}
    },
    ...(pilot?{creekWindpassFirstLoop:pilot}:{}),
    ...(kilnSouth?{creekKilnSouthFirstLoop:kilnSouth}:{}),
    ...(bambooWalk&&windLoop?{windpassBambooWalk:Object.freeze({move:bambooWalk.move,read:bambooWalk.read,
      inspectOwn:bambooWalk.inspectOwn})}:{}),
    ...(fourth?{sealedWindpass:Object.freeze({
      status:()=>placing||transferring||draining?pendingFourth():fourthRoom?.status()??pendingFourth(),
      close(){
        try{
          if(!placing&&!transferring&&!draining&&fourthRoom?.close())
            return Object.freeze({status:'sealed-terrain-closed' as const,publicEntry:false as const});
        }catch{/* A sealed close can be retried without closing or writing any original room. */}
        return pendingFourth();
      },
      withdraw(){fourthRoom?.withdraw();},
    })}:{}),
    firstWheat:firstWheat===null?null:orchardChapterActionView(firstWheat),
    terraces:terraces?orchardChapterActionView(terraces.actions):null,
    mills:mills?orchardChapterActionView(mills.actions):null,
    ...(production?{firstMill:orchardChapterActionView(Object.freeze({
      grind:production.grind,reconcile:production.reconcile,
      readOwn:shifts&&residents&&chapterScope===null?withMillAfterword:production.readOwn,
    }))}:{}),
    ...(custody&&localK===null?{firstK:shifts&&residents&&chapterScope===null?
      Object.freeze({...custody.actions,readOwn:withKAfterword}):custody.actions}:{}),
    ...(drySeal&&localK===null?{firstKDrySeal:Object.freeze({
      sealAtK:(s:S,k:unknown,request:unknown)=>runKDrySeal(()=>drySeal!.actions.sealAtK(s,k,request),
        ()=>deny('orchard-k-dry-seal-in-progress')),
      reconcile:(s:S,request:unknown)=>runKDrySeal(()=>drySeal!.actions.reconcile(s,request),
        ()=>deny('orchard-k-dry-seal-in-progress')),
      readOwn:(s:S,k:unknown)=>runKDrySeal(()=>drySeal!.actions.readOwn(s,k),
        ()=>deny('orchard-k-dry-seal-in-progress')),
    })}:{}),
    nearbyResidents:residents?.nearby??null,
    shifts:presentedShifts,
    closeVacant,
    ...(formal===null?{}:{provesVacantOriginalFormalPair,
      closeProvedVacantOriginalFormalPair:()=>provesVacantOriginalFormalPair()?closeVacant():null,
      readOriginalFormalClosedRoomSet(){
      try{
        // The original controls can still prove the retained raw after the
        // local rooms retire. This is native room-close evidence only, not
        // a process-close, cold recovery ticket or actor/terrain receipt.
        const owner=formal?.owner;
        if(!owner)return null;
        const local=()=>retired&&draining&&!placing&&!transferring&&!arrivalUnconfirmed&&
          bodies.size===0&&areas.length===2&&closing[dawn]==='closed'&&closing[creek]==='closed'&&
          dawnCreekTransactionState(db)==='idle'&&originalFormalClaimIsCurrent(db,owner,false)&&
          exactCreekWitnessInstallation();
        if(!local())return null;
        const source=pinOriginalCreekWitnessFile(db),version=db.get('PRAGMA main.data_version',[])?.data_version;
        if(!source||!source(false)||typeof version!=='number'||!Number.isSafeInteger(version))return null;
        const read=()=>{
          const rows=db.all('SELECT id,owner_id,status,world_tick,last_active_at FROM main.rooms LIMIT 3',[]);
          if(rows.length!==2)return null;
          const result:Array<Readonly<{region:typeof dawn|typeof creek;observedRoomTick:number;databaseRoomTick:number;
            finalNativeFrame:number;savedTerrainFrame:number;closedAt:number;originalCloseAudit:number}>>=[];
          for(const region of [dawn,creek] as const){
            const room=runtime(region),world=sim(region),store=writers.adapters[region],row=rows.find(r=>r.id===room.id);
            const report=room.lastSaveReport,frame=world.frame,tick=room.state.meta.tick;
            if(!room.confirmsOriginalFormalVacantRoom(store,world,ownerId,RoomStatus.CLOSED)||
                SqliteDb.prototype.connection.call(store)!==db||row?.owner_id!==ownerId||row.status!==RoomStatus.CLOSED||
                typeof row.world_tick!=='number'||!Number.isSafeInteger(row.world_tick)||row.world_tick<0||
                !Number.isSafeInteger(tick)||tick<row.world_tick||!Number.isSafeInteger(frame)||frame<0||
                typeof row.last_active_at!=='number'||!Number.isSafeInteger(row.last_active_at)||row.last_active_at<0||
                !report||report.tick!==tick||report.memRow!==1||report.systemsRow!==1||report.hpSkipped||report.ledgerDropped||report.systemsDropped)
              return null;
            const event=db.get("SELECT id,tick,actor_id,payload_json,created_at FROM main.room_events WHERE room_id=? AND kind='ROOM_STATUS' ORDER BY id DESC LIMIT 1",[room.id]);
            const saved=db.all('SELECT room_id,seed,size_cells,frame,fluid_blob FROM main.room_world_state WHERE room_id=? LIMIT 2',[room.id]),terrain=saved[0];
            if(typeof event?.id!=='number'||!Number.isSafeInteger(event.id)||event.id<1||event.tick!==row.world_tick||
                event.actor_id!==null||event.created_at!==row.last_active_at||
                event.payload_json!=='{"from":"OPEN","to":"CLOSED"}'&&event.payload_json!=='{"from":"SLEEPING","to":"CLOSED"}'||
                saved.length!==1||!terrain||terrain.room_id!==room.id||terrain.size_cells!==world.sizeCells||terrain.seed!==world.worldSeed||
                typeof terrain.frame!=='number'||!Number.isSafeInteger(terrain.frame)||terrain.frame<0||terrain.frame>frame||
                !(terrain.fluid_blob instanceof Uint8Array)||terrain.fluid_blob.length===0)return null;
            // Original closeSavedEmptyVisit does not publish the current
            // in-memory tick into rooms.world_tick. Preserve both facts.
            result.push(Object.freeze({region,observedRoomTick:tick,databaseRoomTick:row.world_tick,
              finalNativeFrame:frame,savedTerrainFrame:terrain.frame,
              closedAt:row.last_active_at,originalCloseAudit:event.id}));
          }
          return Object.freeze(result);
        };
        const first=read(),last=first&&read();
        return first&&last&&JSON.stringify(first)===JSON.stringify(last)&&local()&&source(false)&&
          db.get('PRAGMA main.data_version',[])?.data_version===version?
          Object.freeze({status:'two-original-native-rooms-closed' as const,rooms:first,rawClosedByThisOperation:false as const,coldReentry:false as const}):null;
      }catch{return null;}
    }}),
    /** Scope selector for the genuine existing two-room first-chapter
     * read. Never opens or installs its own runtime and never gives a seat. */
    originalFirstChapterScope:()=>originalStandaloneJournalRead&&hasOriginalNodeSqliteAdapter(db),
    ...(formal===null?{}:{originalDawnPhoneState:opening.originalDawnPhoneState}),
    ...(formal?.westFirst===true?{originalWestRoundTripBookmark:opening.readOriginalWestRoundTripBookmark}:{}),
    /** Private chapter receipt. Re-read by the bridge before any departure. */
    creekHandoff:bridge.creek.ownHandoff,
    /** Trusted server scheduler owns first join and same-visit reattachment.
     * A crossing already places the destination before returning success. */
    materializeOwn(j:J,savedSeat?:TrustedDawnCreekSeat){
      if(selectedD2Blocked()||draining||placing||transferring||windLoop?.blocked()||southLoop?.blocked())return deny('arrival-in-progress');
      placing=true;
      try{return placeOwn(j,savedSeat);}
      catch{return deny(arrivalUnconfirmed?'arrival-unconfirmed':'arrival-unavailable');}
      finally{placing=false;}
    },
    crossOwn:(s:S,request:unknown)=>formal?.westFirst===true?deny('selected-original-west-carrier-only'):crossOwnCore(s,request,false),
    ...(formal?.westFirst===true?{
      crossOriginalFormalWestFirstOwn:(s:S,request:unknown)=>firstWestObservationBlocked()?
        deny('selected-original-creek-observation-pending'):crossOwnCore(s,request,true),
      pinOriginalWestFirstRetainedVisit:(actor:string,region:typeof dawn|typeof creek,visit:number)=>firstWestHistory(actor,region,visit),
    }:{}),
    ...(formal?.westFirst===true&&formal.westObserve===true?{observeOriginalFormalCreekFirstOwn}:{}),
    ...(selectedD2?{readOriginalFormalCreekOwnD2,
      actOriginalFormalCreekOwnD2:(s:S,action:OriginalCreekD2Action,ref:string)=>runOriginalFormalCreekOwnD2(s,action,ref,'act'),
      settleOriginalFormalCreekOwnD2:(s:S,action:OriginalCreekD2Action,ref:string)=>runOriginalFormalCreekOwnD2(s,action,ref,'settle')}:{}),
    /** Same request, held installation only. Do not retry the crossing. */
    reconcileCrossing(s:S,request:unknown){
      const p=pending;
      if(!p||request!==p.request||transferring||placing||millWorkHeld||kCustodyHeld||kDrySealHeld||kDrySealInvoking||!openedSave()||
          dawnCreekTransactionState(db)!=='idle')return deny('no-matching-held-crossing');
      transferring=p;
      try {
        const a=authority.seatOf(s);
        if(!a||!same(a,domain)||a.actorId!==p.actor||authority.currentSessionOf(p.actor)!==s||
            !((a.region===p.region&&a.visit===p.visit)||(a.region===p.to&&a.visit===p.visit+1)))
          return deny('no-current-crossing-seat');
        return settlePassage(p);
      } catch {return deny('crossing-read-unavailable');}
      finally {transferring=null;}
    },
    leaveOwn(s:S){
      if(formal?.westFirst===true||!orchardChapterIdle()||kDrySealInvoking)return false;
      const a=seat(s);
      return !!a&&saveVisit(a.actorId,a.region,a.visit,()=>{
        const current=seat(s);
        return current?.actorId===a.actorId&&current.region===a.region&&current.visit===a.visit;
      },true);
    },
    ...(formal===null?{}:{releaseOriginalFormalOwn(s:S,a:TrustedDawnCreekSeat,local:()=>boolean){
      const unavailable=()=>Object.freeze({status:'unavailable' as const});
      const unknown=()=>Object.freeze({status:'unknown' as const});
      const owner=formal?.owner,actor=a.actorId,visit=a.visit,region=a.region;
      if(firstWestObservationBlocked()||!owner||actor!==ownerId||(region!==dawn&&region!==creek)||!Number.isSafeInteger(visit)||visit<0||
          !same(a,domain)||!local()||!orchardChapterIdle()||draining||retired||pending||arrivalUnconfirmed||
          kDrySealInvoking||dawnCreekTransactionState(db)!=='idle')return unavailable();
      let invoked=false;
      try{
        const room=runtime(region),w=sim(region),adapter=writers.adapters[region],source=bodies.get(actor);
        const native=room.pinOriginalDetachedLowlandsActor(adapter,w,actor),file=pinOriginalCreekWitnessFile(db);
        const versionAt=db.get('PRAGMA main.data_version',[])?.data_version;
        if(!native||!file||!source||source.region!==region||source.visit!==visit||typeof versionAt!=='number'||
            !Number.isSafeInteger(versionAt))return unavailable();
        const body=source.body,{x,y,z}=body,frame=w.frame,tick=room.state.meta.tick;
        const hp=w.vitalsOf(actor)?.hp,cap=db.get('SELECT max_hp FROM main.users WHERE id=?',[actor])?.max_hp;
        if(typeof hp!=='number'||!Number.isFinite(hp)||hp<=0||typeof cap!=='number'||
            !Number.isSafeInteger(cap)||cap<1)return unavailable();
        const storedHp=Math.max(0,Math.min(cap,Math.trunc(hp)));
        if(storedHp<=0)return unavailable();
        const durableBody=()=>{
          const p=db.get('SELECT id,pos_x,pos_y,pos_z,hp,max_hp FROM main.users WHERE id=?',[actor]);
          return p?.id===actor&&p.pos_x===x&&p.pos_y===y&&p.pos_z===z&&p.hp===storedHp&&p.max_hp===cap;
        };
        const place=()=>{
          const v=w.vitalsOf(actor);
          return bodies.get(actor)===source&&native()&&w.physics.bodies.get(actor)===body&&
            [x,y,z].every(Number.isFinite)&&body.x===x&&body.y===y&&body.z===z&&w.frame===frame&&
            room.state.meta.tick===tick&&v?.hp===hp&&v?.downed===false;
        };
        const sameFile=(active:boolean)=>file(active)&&originalFormalClaimIsCurrent(db,owner,active)&&
          exactCreekWitnessInstallation()&&db.get('PRAGMA main.data_version',[])?.data_version===versionAt;
        const current=()=>{
          const g=seat(s);
          return !!g&&g.actorId===actor&&g.region===region&&g.visit===visit&&local()&&place();
        };
        if(!current()||!place()||!sameFile(false))return unavailable();
        let image:string|null=null;
        const capture=(active:boolean)=>{
          if(!place()||!sameFile(active)||!durableBody())return false;
          const row=writers.readOriginalFormalDepartureImage(actor,region,visit,true,active);
          if(row===null||!sameFile(active)||!place())return false;
          if(active){if(image!==null)return false;image=row;return true;}
          return row===image;
        };
        const gone=()=>!bodies.has(actor)&&room.confirmsOriginalFormalOwnerReleased(adapter,w,actor)&&
          room.ownerId===actor&&dawnCreekTransactionState(db)==='idle';
        invoked=true;
        if(!saveVisit(actor,region,visit,current,true,undefined,{capture}))return unknown();
        const terminal=()=>{
          try{
            return image!==null&&gone()&&sameFile(false)&&durableBody()&&
              writers.readOriginalFormalDepartureImage(actor,region,visit,false,false)===image&&
              sameFile(false)&&gone();
          }catch{return false;}
        };
        return terminal()?Object.freeze({status:'released' as const,current:terminal}):unknown();
      }catch{return invoked?unknown():unavailable();}
    }}),
    /** Resolve only the already held crossing for the disconnected source.
     * No request is supplied and no new crossing, admission or token is made.
     * Keep the grant detached even when the committed target wins. */
    settleRevokedCrossing(actor:string,region:Area,visit:number){
      if(kDrySealInvoking)return null;
      if(windLoop?.held())return windLoop.settleRevoked(actor,region,visit);
      if(southLoop?.held())return southLoop.settleRevoked(actor,region,visit);
      const p=pending;
      if(!p||p.actor!==actor||p.region!==region||p.visit!==visit||draining||placing||transferring||
         benchPaused||wheatPaused||millWorkHeld||kCustodyHeld||kDrySealHeld||bridge.unconfirmedCrossing()===null)return null;
      const revoked=()=>pending===p&&dawnCreekTransactionState(db)==='idle'&&openedSave()&&
        ownsInstallation('ready')&&authority.hasOwnCharacter(actor)&&authority.currentSessionOf(actor)===null&&
        authority.detachedVisit?.(actor,region,visit)==='revoked';
      transferring=p;
      try{
        if(!revoked())return null;
        return settlePassage(p,revoked);
      }catch{return null;}finally{transferring=null;}
    },
    /** Server-only cleanup of a known visit, including committed but not yet
     * rebound arrivals. A dropped transport has no gameplay authority here. */
    settleDetached(actor:string,region:Area,visit:number,mode:'grace'|'revoked'){
      if(firstWestObservationBlocked()&&actor===ownerId&&region===creek&&visit===1)return false;
      if(!orchardChapterIdle()||kDrySealInvoking||(mode!=='grace'&&mode!=='revoked'))return false;
      if(millWorkHeld&&(mode!=='revoked'||region!==orchard||!revokedWriter(actor,region,visit)||
         !production?.settleRevoked(actor,visit)))return false;
      if(kCustodyHeld&&(mode!=='revoked'||region!==orchard||!revokedWriter(actor,region,visit)||
         !custody?.settleRevoked(actor,visit)))return false;
      if(kDrySealHeld&&(mode!=='revoked'||region!==orchard||!revokedWriter(actor,region,visit)||
         !runKDrySeal(()=>drySeal?.settleRevoked(actor,visit)===true,()=>false)))return false;
      if(benchPaused||wheatPaused){
        if(mode!=='revoked'||!revokedWriter(actor,region,visit))return false;
        if(benchPaused&&(region!==dawn||!opening.settleRevokedBench(actor,visit)))return false;
        if(wheatPaused&&(region!==orchard||!wheat?.settleRevoked(actor,visit)))return false;
      }
      return saveVisit(actor,region,visit,()=>
        authority.detachedVisit?.(actor,region,visit)===mode&&authority.currentSessionOf(actor)===null,
        mode==='revoked',mode);
    },
    moveOwn(s:S,move:Parameters<RoomRuntime['applyMove']>[1]){
      if(firstWestObservationBlocked()||!orchardChapterIdle()||placing||transferring||kDrySealInvoking||windLoop?.blocked()||southLoop?.blocked())return null;
      // W0 and K0 hold real return feet. Neither stands in for a new local walk.
      const a=seat(s);return a&&a.region!==windpass&&a.region!==kiln&&orchardChapterIdle()?runtime(a.region).applyMove(a.actorId,move):null;
    },
    /** No authority/preview tool, unrestricted legacy RoomRuntime action or identity is projected. */
    dawn:orchardChapterActionView(Object.freeze({read:opening.readOwn,inspect:opening.inspectFountain,confirm:opening.confirmFountain,
      choose:opening.chooseShift,take:opening.takePost,return:opening.returnPost,deliver:opening.deliverPost,
      lamp:opening.readReturnLamp,bookmark:opening.keepBookmark,craft:opening.craftOnBench,
      craftAxe:opening.craftAxe,readBench:opening.readBench,reconcileBench:opening.reconcileBench})),
    creek:selectedWestCreekActionView(Object.freeze({
      read(s:S){
        if(originalStandaloneJournalRead)return hasOriginalNodeSqliteAdapter(db)?
          bridge.creek.readOwnCommittedNative(s):deny('creek-journal-read-unavailable');
        // The trusted host's standalone read must not report a staged journal.
        try {
          if(dawnCreekTransactionState(db)==='idle'){
            const journal=bridge.creek.readOwn(s);
            if(dawnCreekTransactionState(db)==='idle')return journal;
          }
        } catch { /* An unreadable journal is not an empty or committed one. */ }
        return deny('creek-journal-read-unavailable');
      },
      observe:bridge.creek.observe,waterworks,
      accept(s:S,r:'repair'|'courier'|'ecology'){
        return r==='repair'||r==='ecology'||(r==='courier'&&post?.allowsWork())?
          bridge.creek.accept(s,r):deny('route-not-installed');
      },
      switchUnstartedRoute:bridge.creek.switchUnstartedRoute,
      gather:workshop.actions.gather,craft:workshop.actions.craft,
      fit(...args:Parameters<typeof repair.actions.fit>){
        const work=repair.actions.fit(...args);
        if(work.status!=='guide-board-held')return work;
        try {requireOrchardChapterIdle();return Object.freeze({...work,journal:bridge.creek.workFromRoom(args[0],'prepare',work.orderId)});}
        catch {return Object.freeze({...work,journalStatus:'read-owned-preparation-again' as const});}
      },
      install(...args:Parameters<typeof repair.actions.install>){
        const work=repair.actions.install(...args);
        if(work.status!=='installed-and-flowing')return work;
        // The real commit is already durable. If C1 bookkeeping fails, expose
        // the committed water and explicit retry of the journal only (no re-spend).
        try {
          requireOrchardChapterIdle();
          const journal=bridge.creek.workFromRoom(args[0],'work',undefined,work.revision);
          requireOrchardChapterIdle();
          return Object.freeze({...work,journal,commission:bridge.creek.syncMinimumFromRoom()});
        }
        catch {return Object.freeze({...work,journalStatus:'read-committed-water-again' as const});}
      },
      refund:repair.actions.refundUnused,
      filter:Object.freeze({
        sample:filterWork.sample,fit:filterWork.fit,return:filterWork.return,read:filterWork.read,
        install(s:S){
          const work=filterWork.install(s);
          if(work.status!=='own-filter-fitted')return work;
          try{
            requireOrchardChapterIdle();
            const p=bridge.creek.workFromRoom(s,'prepare');
            if(p.status!=='own-creek-journal')return Object.freeze({...work,journal:p});
            requireOrchardChapterIdle();
            return Object.freeze({...work,journal:bridge.creek.workFromRoom(s,'work')});
          }catch{return Object.freeze({...work,journalStatus:'read-own-fitted-filter-again' as const});}
        },
      }),
      post:Object.freeze({
        read:(s:S)=>post?.actions.read(s)??deny('formal-post-not-installed'),
        reclaim:bridge.creek.reclaimCourier,
        pickup:(s:S)=>post?.actions.pickup(s)??deny('formal-post-not-installed'),
        stamp:(s:S)=>post?.actions.stamp(s)??deny('formal-post-not-installed'),
        return:(s:S,expectedSeq?:unknown)=>post?.actions.return(s,expectedSeq)??deny('formal-post-not-installed'),
        receive(s:S){
          const received=post?.actions.receive(s)??deny('formal-post-not-installed');
          if(received.status!=='own-registered-post')return received;
          // Both facts derive from one already received batch. Durable mail is
          // never reissued or re-signed to retry a C1 write.
          try {
            requireOrchardChapterIdle();
            const prep=bridge.creek.workFromRoom(s,'prepare',Object.freeze({kind:'d2-original-receive',seq:received.consignmentSeq}));
            if(prep.status!=='own-creek-journal')return Object.freeze({...received,journal:prep});
            requireOrchardChapterIdle();
            // A delivered packet without live water cannot sign work. The
            // same physical batch remains available to the qualified courier.
            if(!repair.latestMinimumCommission())return Object.freeze({...received,journal:prep});
            return Object.freeze({...received,journal:bridge.creek.workFromRoom(s,'work')});
          } catch {return Object.freeze({...received,journalStatus:'read-committed-mail-again' as const});}
        },
        openSluice(s:S,raw:Parameters<typeof repair.actions.openCourierSluice>[1]){
          const request=repair.readCourierSluiceRequest(raw);
          if(!request)return deny('invalid-d2-water-request');
          if(request.expectedPublicRevision!==live.publicRevision||live.minimumSupply||
             !repair.canOperateReceivedCourierSluice(s))
            return deny('need-own-signed-spare-and-active-worker-at-actual-sluice');
          if(!repair.readCourierSluiceRequest(request))return deny('invalid-d2-water-request');
          // On restart/after an ambiguous receive-journal response, re-read
          // the single durably received packet; no additional pickup/debit.
          try {
            const prep=bridge.creek.workFromRoom(s,'prepare');
            if(prep.status!=='own-creek-journal'||prep.route!=='courier'||!prep.conditions.prepared)return prep;
          }catch{return deny('read-committed-mail-again');}
          requireOrchardChapterIdle();
          const work=repair.actions.openCourierSluice(s,request);
          if(work.status!=='courier-sluice-installed-and-flowing')return work;
          try{
            requireOrchardChapterIdle();
            const journal=bridge.creek.workFromRoom(s,'work',undefined,Object.freeze({
              kind:'d2-original-sluice',revision:work.revision,requestId:request.requestId,
            }));
            requireOrchardChapterIdle();
            return Object.freeze({...work,journal,commission:bridge.creek.syncMinimumFromRoom()});
          }
          catch{return Object.freeze({...work,journalStatus:'read-committed-d2-water-again' as const});}
        },
      }),
      ecology:Object.freeze({
        observe(s:S,request:string){
          const work=shore.observe(s,request);
          if(work.status!=='own-bank-survey')return work;
          try{
            requireOrchardChapterIdle();
            const token=authorPair===null&&southOpen===null&&!explicitMemoryCreekChapter()?shore.freshSurveyWorkId(work):null;
            const journal=token===null?bridge.creek.workFromRoom(s,'prepare'):
              bridge.creek.workFromRoom(s,'prepare',Object.freeze({kind:'d3-original-survey',token}));
            return Object.freeze({...work,journal});
          }
          catch{return Object.freeze({...work,journalStatus:'read-committed-survey-again' as const});}
        },
        offer:shore.offerRack,refund:shore.releaseUnused,readParked:shore.readParked,
        maintain(s:S){
          const work=shore.signMaintenance(s);
          if(work.status!=='own-shore-maintenance-signed')return work;
          try {requireOrchardChapterIdle();return Object.freeze({...work,journal:bridge.creek.workFromRoom(s,'work')});}
          catch {return Object.freeze({...work,journalStatus:'read-own-maintenance-again' as const});}
        },
        spill(...args:Parameters<typeof repair.actions.openEcologySpillway>){
          const work=repair.actions.openEcologySpillway(...args);
          if(work.status!=='ecology-spillway-installed-and-flowing')return work;
          try {
            requireOrchardChapterIdle();
            const nativeOriginal=authorPair===null&&southOpen===null&&!explicitMemoryCreekChapter();
            const original=nativeOriginal?repair.originalEcologyOpening(work):null;
            if(nativeOriginal&&!original){
              requireOrchardChapterIdle();
              return Object.freeze({...work,journalStatus:'read-committed-water-again' as const,
                commission:bridge.creek.syncMinimumFromRoom()});
            }
            const journal=original===null?bridge.creek.workFromRoom(args[0],'work'):
              bridge.creek.workFromRoom(args[0],'work',undefined,Object.freeze({
                kind:'d3-original-spill',revision:work.revision,requestId:original.requestId,token:original.token,
              }));
            requireOrchardChapterIdle();
            return Object.freeze({...work,journal,commission:bridge.creek.syncMinimumFromRoom()});
          }
          catch {return Object.freeze({...work,journalStatus:'read-committed-water-again' as const});}
        },
      }),
      record(s:S,k:'prepare'|'work'){return bridge.creek.workFromRoom(s,k);},
      witness:bridge.creek.witness,
      /** Authoritative inventory and station data only; no visual bundle is approved here. */
      workshopState(s:S){return workshop.actions.read(s);},
    })),
    advance() {
      // Room steps also save current bodies and bags in the background.
      if(firstWestObservationBlocked()||(authorPair!==null&&!orchardChapterIdle()))return false;
      if(draining||placing||transferring||kDrySealInvoking||windLoop?.blocked()||southLoop?.blocked()||
          bridge.unconfirmedCrossing()!==null||!validSave())return false;
      // Keep the original Creek retreat in the saved frame while the only
      // actor holds K0. Neither a K0 step nor an empty-room water step occurs.
      for(const [actor,b] of bodies)if(b.region===kiln||!writers.current(actor,b.region,b.visit))return false;
      // Restored mill water does not prove that the original SQLite root is idle.
      // J reservations use the same root. Room steps can write metadata outside the asset save.
      if((mills||orchardGrainReservation)&&dawnCreekTransactionState(db)!=='idle')return false;
      if(dawnResidents){
        if(!dawnResidents.advanceOriginalFrame(()=>
          writers.adapters[dawn].runPrivateDawnResidentFrame(()=>{opening.runtime.step(null);})))return false;
        rt.step(null);
        if(!dawnResidents.canAdvance())return false;
        shore.afterMobTick();
        return dawnResidents.canAdvance();
      }
      if(!dedicatedAuthorIngress){
        opening.runtime.step(null);rt.step(null);high?.room.step(null);shore.afterMobTick();
        if(windLoop)bambooWalk?.advance(); // Never step a station-only or unverified fourth room.
        return true;
      }
      if(!orchardChapterIdle())return false;
      opening.runtime.step(null);
      if(!orchardChapterIdle())return false;
      rt.step(null);
      if(!orchardChapterIdle())return false;
      high?.room.step(null);
      if(!orchardChapterIdle())return false;
      shore.afterMobTick();
      return orchardChapterIdle();
    },
    // Actual stage hosts stay server-only. The room owner uses them for private render/input and shutdown.
    internal:Object.freeze({dawn:opening.world,creek:world,orchard:high?.world??null,
      ...(dawnResidents===null?{}:{dawnFirstResidentFrame:dawnResidents.firstNativeFrame}),
      ...(orchardChapter===null?{}:{orchardPersonalChapter:localK===null?Object.freeze({...orchardChapter.actions,
        workAndFileOwnOrchardSecondMill,readOwnHighBankRoutes:readOwnOrchardHighBankRoutes}):
        orchardChapterActionView(Object.freeze({...orchardChapter.actions,workAndFileOwnOrchardSecondMill,
          readOwnHighBankRoutes:readOwnOrchardHighBankRoutes}))}),
      ...(localK===null||!custody||!drySeal?{}:{orchardPersonalLocalK:personalLocalKActions()}),
      ...(pairedOrder===null?{}:{creekAuthorPair:Object.freeze({
        offer:pairedOrder.offer,accept:pairedOrder.accept,readOwn:pairedOrder.readOwn,
        cancel:pairedOrder.cancel,complete:pairedOrder.complete,
      })}),
      creekOwnMaintenance(s:S,kind:CreekNativeMaintenanceKind){
        return kind==='d1-filter-install'?filterWork.nativeOwnMaintenance(s):
          kind==='d3-shore-sign'?shore.nativeOwnMaintenance(s):null;
      },
    }),
    retire(){if(selectedD2Blocked()||!orchardChapterIdle()||windLoop?.blocked()||southLoop?.blocked()||
        (southOpen!==null&&bodies.size>0)||(localK!==null&&(kDrySealInvoking||bodies.size>0||!canWrite())))return;
      // The separately selected local K file can have a native member before
      // the warm bodies map is published. Retain every uncertain original
      // arrival / transfer / close; this is not a new recovery or release.
      if(localK!==null){
        try{
          if(retired||arrivalUnconfirmed||placing||transferring||draining||pending!==null||
              dawnCreekTransactionState(db)!=='idle'||nativeAreas().some(r=>runtime(r).members.size!==0||
                sim(r).playerCount!==0||!absent(r,ownerId)))return;
        }catch{return;}
      }
      retired=true;residents?.stop();regions.retire();bound!.close();bodies.clear();},
  });
}


/** Only the allocator's baseline plus its one initial, pristine owner may
 * precede an explicit sealed install. Unreadable is not clean. */
function coldSealedWindpassBoot(db:SqlConnection,owner:string,state:'idle'|'active'){
  const empty=['rooms','room_players','room_chunks','user_sessions','ai_alchemy_recipes','ai_item_instances','room_events'];
  try{
    if(dawnCreekTransactionState(db)!==state||db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[]))return false;
    const tables=db.all("SELECT name FROM main.sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'",[]);
    if(tables.length!==empty.length+2||!['schema_migrations','users',...empty].every(name=>tables.some(t=>t.name===name))||
        empty.some(name=>db.get('SELECT 1 FROM main.'+name+' LIMIT 1',[])))return false;
    const migrations=db.all('SELECT version,name FROM main.schema_migrations',[]);
    if(migrations.length!==1||migrations[0]?.version!==MIGRATION_BASELINE_VERSION||
        migrations[0].name!==MIGRATION_BASELINE_NAME)return false;
    const owners=db.all('SELECT * FROM main.users LIMIT 2',[]),u=owners[0];
    return owners.length===1&&u?.id===owner&&u.inventory_json==='{}'&&u.talent_json==='[]'&&
      u.level===1&&u.exp===0&&u.hp===100&&u.max_hp===100&&u.pos_x===0&&u.pos_y===0&&u.pos_z===0&&
      u.dir===0&&u.state_flag===0&&u.weapon_id===null&&u.ai_weapon_recipe_hash===null&&u.held_item_id===null&&
      u.carrying_entity_id===null&&u.home_room_id===null&&dawnCreekTransactionState(db)===state;
  }catch{return false;}
}
/** Optional sealed native map installation; never a Lowlands Area or actor route. */
export const SEALED_WINDPASS_TERRAIN_MAP='crimson-windpass-fourth-room-native-terrain@1';
export interface SealedWindpassTerrainSpec {
  readonly roomId:string;
  readonly mapVersion:typeof SEALED_WINDPASS_TERRAIN_MAP;
  readonly allocation:FreshR2TerrainAllocation;
}
function isSealedWindpassTerrainSpec(v:SealedWindpassTerrainSpec|undefined):v is SealedWindpassTerrainSpec {
  return !!v&&v.mapVersion===SEALED_WINDPASS_TERRAIN_MAP&&typeof v.roomId==='string'&&
    /^r2:windpass-terrain:[a-zA-Z0-9._-]{1,88}$/.test(v.roomId);
}

const WINDPASS_NATIVE_SEED=745, WINDPASS_NATIVE_BIOME="SAKURA";
/** Exactly the same original authored geometry for the sealed and private first-visit variants. */
function buildWindpassNative(roomId:string){
  const scene=buildCrimsonWindpassCreekApproachScene();
  if(scene.mapVersion!==WINDPASS_CREEK_APPROACH_MAP||scene.width!==80||scene.height!==64||
      scene.engineSize!==80||scene.tiles.length!==6400)throw Error('Changed sealed Windpass terrain source');
  const world=new WorldSim({sizeCells:scene.engineSize,roomId,seed:WINDPASS_NATIVE_SEED,biome:WINDPASS_NATIVE_BIOME,collision:true,mobs:false,wiring:false,
    camps:[],altars:[],archiveSink:null,regionAt:(x,y)=>inside(x,y)?WINDPASS_CHAPTER:null,
    biomeAt:(x,y)=>inside(x,y)?WINDPASS_NATIVE_BIOME:null,allowFluidAdvance:()=>false});
  function inside(x:number,y:number){
    return Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<scene.width&&y<scene.height;
  }
  for(let i=0;i<scene.tiles.length;i++){
    const t=scene.tiles[i]!,x=i%scene.engineSize,y=Math.floor(i/scene.engineSize);
    world.setCell(x,y,t);
    world.fluid.setCell(x,y,{elev:t.elev,base:t.base,solid:world.grid.isSolidAt(x,y),amount:0});
  }
  for(const [x,y] of [scene.entry,WINDPASS_CREEK_APPROACH.staging]){
    const t=world.grid.fieldsAt(x,y);
    if(!inside(x,y)||t.elev!==Elevation.GROUND||t.base!==BaseFluid.GRASS||t.floor!==2||t.obj!==0||
        world.fluid.amountAt(x,y)!==0||!canEnter(null,t,0)||world.physics.isBlockedAt(x+.5,y+.5,RADIUS_PLAYER))
      throw Error('Sealed Windpass original foot changed');
  }
  for(const [x,y] of [WINDPASS_CREEK_APPROACH.boundaryRock,WINDPASS_NODES.closedBridge,
    WINDPASS_NODES.closedCloud,WINDPASS_NODES.closedShrine]){
    const t=world.grid.fieldsAt(x,y);
    if(!inside(x,y)||t.elev!==Elevation.GROUND||t.base!==BaseFluid.ROCK||t.floor!==0||t.obj!==351||
        world.fluid.amountAt(x,y)!==0||canEnter(null,t,0))throw Error('Sealed Windpass original closure changed');
  }
  return {scene,world,inside};
}

function installSealedWindpassRoom(db:SqlConnection,domain:FormalDawnCreekDomain,ownerId:string,installation:string,
    spec:SealedWindpassTerrainSpec,clock:DawnOpeningRoomOptions['clock'],authorized:()=>boolean) {
  const {roomId,mapVersion}=spec;
  const reservation='r2_lowlands_windpass_terrain_v1';
  const seed=WINDPASS_NATIVE_SEED, biome=WINDPASS_NATIVE_BIOME;
  const scoped={rooms:'id',room_players:'room_id',room_chunks:'room_id',room_chunk_roofs:'room_id',
    room_world_state:'room_id',room_systems_state:'room_id',room_runtime_state:'room_id'} as const;
  function owned(phase:'installing'|'ready'){
    const r=db.get('SELECT * FROM main.'+reservation+' WHERE slot=1',[]);
    return !!r&&r.phase===phase&&r.installation===installation&&r.namespace===domain.worldNamespace&&
      r.world_save===domain.worldSaveId&&r.save_epoch===domain.saveEpoch&&r.content_rev===domain.contentRevision&&
      r.owner===ownerId&&r.room_id===roomId&&r.map_version===mapVersion;
  }
  function absentAssets(){
    for(const [table,col] of Object.entries(scoped)){
      if(db.get('SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE=?',[table]))return false;
      const s=db.get('SELECT name,type FROM main.sqlite_schema WHERE name COLLATE NOCASE=?',[table]);
      if(!s){
        if(table==='rooms'||table==='room_players'||table==='room_chunks')return false;
      }else if(s.name!==table||s.type!=='table'||
          db.get('SELECT 1 FROM main.'+table+' WHERE '+col+'=? LIMIT 1',[roomId]))return false;
    }
    return !db.get("SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE IN "+
      "('schema_migrations','users','r2_lowlands_installation_v1',?)",[reservation]);
  }
  function reserve(){
    // Independent root; original writers are already bound and never consult this slot.
    if(!authorized()||dawnCreekTransactionState(db)!=='active'||!absentAssets())
      throw Error('Sealed Windpass slot is not fresh or approved');
    db.exec('CREATE TABLE main.'+reservation+' ('+
      'slot INTEGER PRIMARY KEY CHECK(slot=1),phase TEXT NOT NULL CHECK(phase IN (\'installing\',\'ready\')),installation TEXT NOT NULL,namespace TEXT NOT NULL,'+
      'world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,content_rev TEXT NOT NULL,owner TEXT NOT NULL,'+
      'room_id TEXT NOT NULL,map_version TEXT NOT NULL) STRICT');
    if(db.run('INSERT INTO main.'+reservation+" VALUES(1,'installing',?,?,?,?,?,?,?,?)",
      [installation,domain.worldNamespace,domain.worldSaveId,domain.saveEpoch,domain.contentRevision,
        ownerId,roomId,mapVersion]).changes!==1||!owned('installing')||!authorized())throw Error('Unconfirmed sealed Windpass reservation');
  }

  if(!authorized()||dawnCreekTransactionState(db)!=='idle')throw Error('Unavailable sealed Windpass installation');
  db.transaction(reserve);
  {
    let closed=false, withdrawn=false;
    const guarded=(phase:'installing'|'ready',state:'idle'|'active')=>
      !withdrawn&&dawnCreekTransactionState(db)===state&&authorized()&&owned(phase);
    if(!guarded('installing','idle'))throw Error('Unconfirmed sealed Windpass reservation root');
    const {scene,world}=buildWindpassNative(roomId);

    const store=new SqliteDb(db), now=clock.nowMs();
    const roomRow=()=>{
      const r=getRoom(store,roomId);
      return !!r&&r.id===roomId&&r.owner_id===ownerId&&r.status===RoomStatus.CLOSED&&r.world_seed===seed;
    };
    if(store.connection()!==db||!Number.isSafeInteger(now)||!guarded('installing','idle'))
      throw Error('Changed sealed Windpass clock or save');
    db.transaction(()=>{
      if(!guarded('installing','active')||!absentAssets())throw Error('Occupied sealed Windpass room key');
      createRoom(store,{id:roomId,ownerId,maxPlayers:1,worldSeed:seed,nowMs:now});
      // Never commit an OPEN or SLEEPING row. The ordinary registries have
      // no object for it and SQL listings always exclude CLOSED rows.
      if(setRoomStatus(store,roomId,RoomStatus.CLOSED,now)!==1||!roomRow()||!guarded('installing','active'))
        throw Error('Could not reserve a closed Windpass row');
    });
    if(!guarded('installing','idle')||!roomRow())throw Error('Closed Windpass row not confirmed');

    const room=new RoomRuntime({roomId,ownerId,clock,host:world,worldSeed:seed,maxPlayers:1,requireJoinToken:true,
      spawnOrigin:{x:scene.entry[0]+.5,y:scene.entry[1]+.5}},store);
    const rootState=()=>{
      if(!authorized()||!owned('installing')||!roomRow()||withdrawn)return undefined;
      const state=dawnCreekTransactionState(db);
      return state==='unknown'?undefined:state==='active';
    };
    const saveUnknown=world.bindR2SmallWaterRoot(store,rootState);
    const span=scene.engineSize/CHUNK_W;
    const bytesEqual=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
    function exactSaved(){
      if(!roomRow()||room.status!==RoomStatus.OPEN||room.members.size||world.physics.bodies.size||
          world.frame!==0||saveUnknown()!==false||world.dirtyChunkCount()!==0)return false;
      const coords=listRoomChunkCoords(store,roomId), s=loadWorldState(store,roomId);
      if(coords.length!==span*span||coords.length!==world.grid.chunks.size||
          !s||s.room_id!==roomId||s.seed!==seed||s.biome!==biome||s.size_cells!==scene.engineSize||s.frame!==0||
          !(s.fluid_blob instanceof Uint8Array)||!bytesEqual(s.fluid_blob,packFluidAmounts(world.fluid)))return false;
      for(const {cx,cy} of coords){
        if(cx<0||cy<0||cx>=span||cy>=span)return false;
        const chunk=world.grid.chunks.get(chunkKey(cx,cy)), tile=loadChunkCells(store,roomId,cx,cy);
        const roof=loadChunkRoofs(store,roomId,cx,cy);
        if(!chunk||!tile||tile.length!==chunk.cells.length||!tile.every((v,i)=>v===chunk.cells[i])||
            !roof||!bytesEqual(roof,encodeRoofRle(chunk.roofs)))return false;
      }
      return db.get('SELECT 1 FROM main.room_players WHERE room_id=? LIMIT 1',[roomId])===undefined;
    }
    function checked(phase:'installing'|'ready'){
      if(closed||!guarded(phase,'idle'))return false;
      const read=db.transaction(()=>guarded(phase,'active')&&exactSaved()&&guarded(phase,'active'));
      return read&&guarded(phase,'idle');
    }
    // Only this original empty native save runs. Neither the scheduler nor
    // any token, world object, player port or gameplay service is published.
    if(!guarded('installing','idle')||!room.saveWorldNow('dispose'))throw Error('Sealed Windpass native save failed');
    const report=room.lastSaveReport;
    if(!report||report.tick!==0||report.memRow!==1||report.systemsRow!==1||report.hpSaved||report.hpSkipped||
        report.ledgerSaved||report.ledgerDropped||report.systemsDropped||!checked('installing'))
      throw Error('Sealed Windpass native checkpoint did not read back');

    db.transaction(()=>{
      if(!guarded('installing','active')||!exactSaved()||db.run('UPDATE main.'+reservation+
          " SET phase='ready' WHERE slot=1 AND phase='installing' AND installation=?",[installation]).changes!==1||
          !guarded('ready','active'))throw Error('Sealed Windpass ready state not confirmed');
    });
    if(!checked('ready'))throw Error('Unconfirmed sealed Windpass registration');
    return Object.freeze({
      status(){
        try{
          if(!checked('ready'))return null;
          return Object.freeze({status:'sealed-native-terrain' as const,region:WINDPASS_CHAPTER,mapVersion,
            sourceMap:WINDPASS_CREEK_APPROACH_MAP,roomId,width:scene.width,height:scene.height,frame:0 as const,
            terrainPersisted:true as const,publicEntry:false as const,passage:false as const,
            gameplay:false as const,fixedChapter:false as const});
        }catch{return null;}
      },
      close(){
        if(closed)return true;
        if(!checked('ready')||!room.closeSavedEmptyVisit(store)||!guarded('ready','idle'))return false;
        closed=true;
        return true;
      },
      withdraw(){withdrawn=true;},
    });
  }
}

/** Not #777's sealed-only room. This spec is a separate private authority
 * choice on another genuinely newly allocated database. Never migrate. */
export interface CreekWindpassFirstLoopSpec {
  readonly revision:typeof CREEK_WINDPASS_FIRST_LOOP;
  readonly roomId:string;
  readonly mapVersion:typeof WINDPASS_FIRST_VISIT_MAP;
  readonly allocation:FreshR2TerrainAllocation;
}
function isCreekWindpassFirstLoopSpec(v:CreekWindpassFirstLoopSpec):boolean{
  return v.revision===CREEK_WINDPASS_FIRST_LOOP&&v.mapVersion===WINDPASS_FIRST_VISIT_MAP&&
    typeof v.roomId==='string'&&/^r2:windpass-active:[a-zA-Z0-9._-]{1,88}$/.test(v.roomId);
}

/** All native writes stay on the original connection and original actor adapter.
 * Failure leaves this new room quarantined, never published or taken over. */
function installWindpassFirstNativeRoom(db:SqlConnection,store:SqliteDb,domain:FormalDawnCreekDomain,
    ownerId:string,installation:string,spec:CreekWindpassFirstLoopSpec,clock:DawnOpeningRoomOptions['clock'],
    authorized:()=>boolean,watchBamboo=false){
  const {roomId,revision,mapVersion}=spec, table='main.r2_lowlands_active_windpass_v1';
  const seed=WINDPASS_NATIVE_SEED, biome=WINDPASS_NATIVE_BIOME;
  const scoped=[installation,domain.worldNamespace,domain.worldSaveId,domain.saveEpoch,domain.contentRevision,
    ownerId,roomId,mapVersion,revision];
  const selector='slot=1 AND installation=? AND namespace=? AND world_save=? AND save_epoch=? AND content_rev=? AND owner=? AND room_id=? AND map_version=? AND revision=?';
  const {scene,world,inside}=buildWindpassNative(roomId);
  const markerIsOriginal=(()=>{
    if(!watchBamboo)return ()=>false;
    const [x,y]=WINDPASS_SITES.loanDesk.at,grid=world.grid,cx=Math.floor(x/CHUNK_W),cy=Math.floor(y/CHUNK_W);
    const chunk=grid.getChunk(cx,cy);
    if(!chunk)throw Error('Original bamboo marker not installed');
    const current=chunk.watchObject(x%CHUNK_W,y%CHUNK_W,WINDPASS_SITES.loanDesk.obj);
    return ()=>world.grid===grid&&grid.getChunk(cx,cy)===chunk&&current();
  })();
  const now=clock.nowMs();
  const owns=(phase:'installing'|'ready')=>db.get('SELECT phase FROM '+table+' WHERE '+selector,scoped)?.phase===phase;
  function closedRow(){
    const r=getRoom(store,roomId);
    return r?.id===roomId&&r.owner_id===ownerId&&r.status===RoomStatus.CLOSED&&r.world_seed===seed&&r.max_players===1;
  }
  function under(state:'idle'|'active'){
    return dawnCreekTransactionState(db)===state&&store.connection()===db&&authorized()&&
      !db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])&&dawnCreekTransactionState(db)===state;
  }
  if(!Number.isSafeInteger(now)||!under('idle'))throw Error('Invalid private Windpass native installation');
  db.transaction(()=>{
    if(!under('active')||getRoom(store,roomId)||
        db.get('SELECT 1 FROM main.room_players WHERE room_id=? LIMIT 1',[roomId])||
        db.get('SELECT 1 FROM main.room_chunks WHERE room_id=? LIMIT 1',[roomId]))
      throw Error('Private Windpass room key not fresh');
    db.exec('CREATE TABLE '+table+" (slot INTEGER PRIMARY KEY CHECK(slot=1),phase TEXT NOT NULL CHECK(phase IN ('installing','ready')),"+
      'installation TEXT NOT NULL,namespace TEXT NOT NULL,world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,content_rev TEXT NOT NULL,'+
      'owner TEXT NOT NULL,room_id TEXT NOT NULL,map_version TEXT NOT NULL,revision TEXT NOT NULL) STRICT');
    if(db.run('INSERT INTO '+table+" VALUES(1,'installing',?,?,?,?,?,?,?,?,?)",scoped).changes!==1||!owns('installing'))
      throw Error('Private Windpass native reservation missing');
    createRoom(store,{id:roomId,ownerId,maxPlayers:1,worldSeed:seed,nowMs:now});
    if(setRoomStatus(store,roomId,RoomStatus.CLOSED,now)!==1||!closedRow()||!under('active'))
      throw Error('Private Windpass must never commit a listed room');
  });
  if(!under('idle')||!owns('installing')||!closedRow())throw Error('Private Windpass reservation unconfirmed');
  // The native trusted landing rejects the admission-token branch. This
  // in-process object is not reachable by a Room list, join route or socket.
  const room=new RoomRuntime({roomId,ownerId,clock,host:world,worldSeed:seed,maxPlayers:1,requireJoinToken:false,
    spawnOrigin:{x:scene.entry[0]+.5,y:scene.entry[1]+.5}},store);
  const saveUnknown=world.bindR2SmallWaterRoot(store,()=>{
    const state=dawnCreekTransactionState(db);
    if(state==='unknown'||!under(state)||!closedRow()||!(owns('installing')||owns('ready')))return undefined;
    return state==='active';
  });
  function knownWorldRow(){
    if(!closedRow()||saveUnknown()!==false||room.status!==RoomStatus.OPEN||room.worldSaveHost!==world||
        room.db!==store||world.roomId!==roomId||world.worldSeed!==seed)return null;
    const persisted=loadWorldState(store,roomId);
    return persisted?.room_id===roomId&&persisted.seed===seed&&persisted.biome===biome&&
      persisted.size_cells===scene.engineSize&&persisted.fluid_blob instanceof Uint8Array&&
      Number.isSafeInteger(persisted.frame)&&persisted.frame>=0&&persisted.frame<=world.frame?persisted:null;
  }
  function exactRoot(){
    const s=knownWorldRow();
    return s!==null&&world.matchesR2SmallWaterCheckpoint(store,s);
  }
  type WaterWitness=Readonly<{frame:number;updatedAt:number;bytes:Uint8Array}>;
  let committedWater:WaterWitness|null=null;
  function nativeKnown(phase:'idle'|'active'='idle'){
    // No external authority callback. The original small-water root and the
    // original committed byte copy, not a plausible pack or old frame number.
    if(dawnCreekTransactionState(db)!==phase||!owns('ready'))return false;
    const persisted=knownWorldRow();
    if(!persisted?.fluid_blob||!sameBytes(persisted.fluid_blob,packFluidAmounts(world.fluid)))return false;
    const prior=committedWater;
    if(prior&&prior.frame===persisted.frame&&prior.updatedAt===persisted.updated_at&&
        sameBytes(prior.bytes,persisted.fluid_blob))return true;
    if(phase!=='idle'||!world.matchesR2SmallWaterCheckpoint(store,persisted))return false;
    committedWater=Object.freeze({frame:persisted.frame,updatedAt:persisted.updated_at,bytes:Uint8Array.from(persisted.fluid_blob)});
    return true;
  }
  function exactUntouchedTerrain(){
    if(!exactRoot()||world.frame!==0||world.dirtyChunkCount()!==0||room.members.size||world.physics.bodies.size||
        db.get('SELECT 1 FROM main.room_players WHERE room_id=? LIMIT 1',[roomId]))return false;
    const span=scene.engineSize/CHUNK_W, coords=listRoomChunkCoords(store,roomId);
    const persisted=loadWorldState(store,roomId), water=packFluidAmounts(world.fluid);
    if(!persisted?.fluid_blob||persisted.fluid_blob.length!==water.length||
        !water.every((b,i)=>b===persisted.fluid_blob![i])||coords.length!==span*span||
        coords.length!==world.grid.chunks.size)return false;
    for(const {cx,cy} of coords){
      if(cx<0||cy<0||cx>=span||cy>=span)return false;
      const chunk=world.grid.chunks.get(chunkKey(cx,cy)),tile=loadChunkCells(store,roomId,cx,cy);
      const roof=loadChunkRoofs(store,roomId,cx,cy), expected=chunk?encodeRoofRle(chunk.roofs):null;
      if(!chunk||!tile||!roof||!expected||tile.length!==chunk.cells.length||roof.length!==expected.length||
          !tile.every((b,i)=>b===chunk.cells[i])||!roof.every((b,i)=>b===expected[i]))return false;
    }
    return true;
  }
  if(!under('idle')||!owns('installing')||!room.saveWorldNow('dispose'))throw Error('Private Windpass original native save failed');
  const report=room.lastSaveReport;
  if(!report||report.tick!==0||report.memRow!==1||report.systemsRow!==1||report.hpSaved||report.hpSkipped||
      report.ledgerSaved||report.ledgerDropped||report.systemsDropped)throw Error('Private Windpass initial native receipt unavailable');
  db.transaction(()=>{
    if(!under('active')||!owns('installing')||!exactUntouchedTerrain()||
        db.run('UPDATE '+table+" SET phase='ready' WHERE "+selector+" AND phase='installing'",scoped).changes!==1||
        !owns('ready')||!under('active'))throw Error('Private Windpass checkpoint not confirmed');
  });
  if(!under('idle')||!owns('ready')||!exactUntouchedTerrain()||(watchBamboo&&!nativeKnown()))
    throw Error('Private Windpass readiness unconfirmed');
  const port=Object.freeze({room,world,store});
  return Object.freeze({port,inside,nativeKnown,markerIsOriginal,sourceSaveConfirmed(){
    // Original saveWorldNow already succeeded for this current source.
    // A clean map may retain its exact prior water row at an earlier frame.
    const saved=room.lastSaveReport;
    return nativeKnown()&&world.dirtyChunkCount()===0&&!!saved&&saved.tick===room.state.meta.tick&&
      saved.memRow===1&&saved.systemsRow===1&&saved.hpSaved===1&&saved.hpSkipped===0&&
      saved.ledgerSaved===1&&saved.ledgerDropped===0&&saved.systemsDropped===0;
  },nativeReady(){
    if(!authorized()||!owns('ready')||!exactRoot())return false;
    return authorized();
  }});
}

/** Private W0 movement sub-port. This stays in its real Lowlands assembly;
 * importing the normal game never adds a route or new permission. */
export const WINDPASS_BAMBOO_WALK='private-windpass-w0-bamboo-walk@1';
interface BambooHost<S>{
  readonly room:RoomRuntime;
  readonly world:WorldSim;
  nativeKnown():boolean;
  markerIsOriginal():boolean;
  runNativeFrame(seat:TrustedDawnCreekSeat,hold:()=>void,run:()=>boolean):boolean;
  holdNativeFrame():void;
  nativeWriter(seat:TrustedDawnCreekSeat):Readonly<{
    body:NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>;current():boolean;
  }>|null;
  current(session:S):TrustedDawnCreekSeat|null;
  currentSessionOf(actor:string):S|null;
  mayWalk(s:S,seat:TrustedDawnCreekSeat):boolean;
}

function bindWindpassBambooWalk<S>(host:BambooHost<S>){
  const unavailable=Object.freeze({status:'windpass-bamboo-unavailable' as const});
  const refused=Object.freeze({status:'windpass-original-walk-refused' as const});
  const unconfirmed=Object.freeze({status:'windpass-original-move-unconfirmed' as const});
  const PAD_HALF=0.21;
  const MAX_INTENT=0.19;
  type Pose=Readonly<{x:number;y:number;z:number}>;
  type Body=NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>;
  type Member=NonNullable<ReturnType<RoomRuntime['members']['get']>>;
  type Window=Readonly<{left:number;right:number;top:number;bottom:number}>;
  type PlaqueTerrain=Readonly<{grid:WorldSim['grid'];fluid:WorldSim['fluid'];physics:WorldSim['physics']}>;
  type PlaqueRun=Readonly<{session:S;terrain:PlaqueTerrain;departedFrame:number;readFrame:number|null;returnedFrame:number|null}>;
  type Trace=Readonly<{body:Body;member:Member;generation:number;visit:number;last:Pose;reachedShelf:boolean;plaque:PlaqueRun|null}>;
  type Point=readonly [number,number];
  const center=([x,y]:Point):Pose=>Object.freeze({x:x+.5,y:y+.5,z:0});
  const at=(p:Pose,f:Pose)=>Math.abs(p.x-f.x)<=PAD_HALF&&Math.abs(p.y-f.y)<=PAD_HALF&&p.z===0;
  const inside=(p:Pose,f:Window)=>p.x>=f.left&&p.x<=f.right&&p.y>=f.top&&p.y<=f.bottom&&p.z===0;
  const same=(a:Pose,b:Pose)=>a.x===b.x&&a.y===b.y&&a.z===b.z;
  const {room,world}=host;
  const [from,miter,land]=WINDPASS_ROADS.creek;
  const stand=center(WINDPASS_NODES.creek),shelf=center(WINDPASS_NODES.shelf);
  if(!from||!miter||!land||!same(center(from),stand)||!same(center(land),shelf)||
      WINDPASS_ROADS.creek.length!==3||from[0]!==miter[0]||miter[1]!==land[1]||
      from[1]<=miter[1]||miter[0]>=land[0]||(from[1]-miter[1])+(land[0]-miter[0])!==16||
      WINDPASS_SITES.loanDesk.anchor!=='shelf'||WINDPASS_SITES.loanDesk.obj!==516)
    throw Error('Original W0 to bamboo shelf changed');
  // Newly authored local sign wording for this existing private read only.
  // Directions name the unchanged original route, not present clearance.
  const wayNotice=Object.freeze({kind:'bamboo-local-return-sign' as const,title:'竹棚回脚牌',
    text:'沿来路先向西到原折点，再向南回 W0 原站脚。这块牌只指本地返路，不办借具、班签或跨岸；是否走得通，还要当下核干脚。',
    bend:Object.freeze([miter[0],miter[1]] as const),backTo:Object.freeze([from[0],from[1]] as const)});
  const windows:readonly Window[]=WINDPASS_ROADS.creek.slice(1).map((cell,i)=>{
    const start=center(WINDPASS_ROADS.creek[i]!),finish=center(cell);
    return Object.freeze({left:Math.min(start.x,finish.x)-PAD_HALF,right:Math.max(start.x,finish.x)+PAD_HALF,
      top:Math.min(start.y,finish.y)-PAD_HALF,bottom:Math.max(start.y,finish.y)+PAD_HALF});
  });
  const rank=(p:Pose)=>Math.max(0,stand.y-p.y)+Math.max(0,p.x-stand.x);
  /** Revoked bamboo permission permits only retreat on the same authored run.
   * The combined rank alone lets a lateral adjustment cancel an outward
   * longitudinal step. Keep that old conservative guard, and reject a
   * definite outward step on one original run. Where both runs overlap at
   * the bend, keep the old gate so legitimate foot alignment is unchanged. */
  function retreatsAlongOriginalRun(start:Pose,finish:Pose){
    const vertical=windows[0]!,horizontal=windows[1]!;
    const onVertical=inside(start,vertical)&&inside(finish,vertical),
      onHorizontal=inside(start,horizontal)&&inside(finish,horizontal);
    if(!onVertical&&!onHorizontal)return false;
    if(onVertical&&!onHorizontal&&finish.y<start.y-1e-9)return false;
    if(onHorizontal&&!onVertical&&finish.x>start.x+1e-9)return false;
    return rank(finish)<=rank(start)+1e-9;
  }
  let trace:Trace|null=null,running=false,permanentFrameHold=false;
  function nativeBoundary(){
    return !permanentFrameHold&&room.status===RoomStatus.OPEN&&room.worldSaveHost===world&&room.id===world.roomId&&
      Object.getPrototypeOf(world)===WorldSim.prototype&&world.applyPlayerMove===WorldSim.prototype.applyPlayerMove&&
      room.applyMove===RoomRuntime.prototype.applyMove&&host.nativeKnown();
  }
  function onDry(p:Pose,mine:Body){
    if(!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.z!==0||!windows.some(win=>inside(p,win)))return false;
    const x=Math.floor(p.x),y=Math.floor(p.y),t=world.grid.fieldsAt(x,y);
    if(t.elev!==Elevation.GROUND||t.base!==BaseFluid.GRASS||t.floor!==2||t.obj!==0||
       world.fluid.amountAt(x,y)!==0||!canEnter(null,t,0)||world.physics.isBlockedAt(p.x,p.y,RADIUS_PLAYER))return false;
    for(const b of world.physics.bodies.values()){
      if(b===mine)continue;
      if(![b.x,b.y,b.z,b.radius].every(Number.isFinite)||b.radius<=0||
          (Math.abs(b.z)<=Math.max(RADIUS_PLAYER,b.radius)&&Math.hypot(b.x-p.x,b.y-p.y)<RADIUS_PLAYER+b.radius))return false;
    }
    return true;
  }
  function externalSeat(s:S){
    const seen=host.current(s);
    if(!seen)return null;
    // Copy before the last server-held session lookup; no later code
    // reads a caller's mutable seat object during the physical fences.
    const a=Object.freeze({...seen});
    return a.region===WINDPASS_CHAPTER&&Number.isSafeInteger(a.visit)&&a.visit>0&&
      host.currentSessionOf(a.actorId)===s?a:null;
  }
  function locate(a:TrustedDawnCreekSeat){
    const store=room.db;
    if(!store||!nativeBoundary())return null;
    const writer=host.nativeWriter(a),p=room.pinPrivateBambooVisitActor(store,world,a.actorId);
    if(!writer||!p||p.body!==writer.body||!p.current()||!writer.current())return null;
    const b=p.body,member=p.member,row=room.playerState(a.actorId),vital=world.vitalsOf(a.actorId);
    if(!member.connected||member.userId!==a.actorId||room.members.size!==1||b.id!==a.actorId||b.radius!==RADIUS_PLAYER||
        !vital||vital.downed||!Number.isFinite(vital.hp)||vital.hp<=0||!row||!same(row,b)||!onDry(b,b))return null;
    const pos=Object.freeze({x:b.x,y:b.y,z:b.z});
    return Object.freeze({a,member,b,pos,frame:world.frame,generation:p.generation,mark:()=>p.current()&&writer.current()});
  }
  type View=NonNullable<ReturnType<typeof locate>>;
  let frameVisit:View|null=null,optedIn:View|null=null,actuallyWalked:View|null=null;
  function stopFrame(){
    permanentFrameHold=true;
    trace=null;optedIn=null;actuallyWalked=null;
    host.holdNativeFrame();
  }
  const store=room.db;
  if(!(store instanceof SqliteDb))throw Error('Private bamboo walk needs the original native Windpass writer');
  room.bindPrivateRegionalFrameFence(store,world,{
    hold:stopFrame,
    currentBambooActor:()=>frameVisit?.a.actorId??null,
    current(){
      const f=frameVisit;
      if(!f||!running||!nativeBoundary()||!f.mark()||world.physics.bodies.get(f.a.actorId)!==f.b||
        room.members.get(f.a.actorId)!==f.member||!f.member.connected||!onDry(f.b,f.b)||
        (world.frame!==f.frame&&world.frame!==f.frame+1))return false;
      const vitality=world.vitalsOf(f.a.actorId);
      return !!vitality&&!vitality.downed&&Number.isFinite(vitality.hp)&&vitality.hp>0;
    },
  });
  const matches=(v:View,t:Trace|null):t is Trace=>!!t&&t.visit===v.a.visit&&t.body===v.b&&t.member===v.member&&
    t.generation===v.generation&&same(t.last,v.pos);
  const sameActor=(a:TrustedDawnCreekSeat,b:TrustedDawnCreekSeat)=>a.actorId===b.actorId&&a.region===b.region&&
    a.visit===b.visit&&a.worldNamespace===b.worldNamespace&&a.worldSaveId===b.worldSaveId&&
    a.contentRevision===b.contentRevision&&a.saveEpoch===b.saveEpoch;
  const sameBinding=(a:View,b:View)=>a.member===b.member&&a.generation===b.generation&&a.b===b.b&&sameActor(a.a,b.a);
  const needsOriginalRetreat=(a:View)=>actuallyWalked!==null&&sameBinding(a,actuallyWalked)&&!at(a.pos,stand);
  const allowed=(s:S,a:TrustedDawnCreekSeat)=>{
    try{return host.mayWalk(s,a)===true;}catch{return false;}
  };
  function forgetPlaque(p:PlaqueRun|null){
    if(p!==null&&trace?.plaque===p)trace=Object.freeze({...trace,plaque:null});
  }
  function forgetPlaqueForMember(m:Member|undefined){
    if(trace!==null&&trace.member===m)forgetPlaque(trace.plaque);
  }
  function begin(s:S,askWalk:boolean){
    const old=trace?.plaque,held=old?.session===s?old??null:null;
    try{
      const a=externalSeat(s),first=a&&locate(a);
      if(!first){forgetPlaque(held);return null;}
      const walk=askWalk&&allowed(s,first.a),last=externalSeat(s);
      // Both permission callbacks and both session lookups are complete.
      // Only local fields/original SQLite are read from this point to write.
      const final=last&&sameActor(last,first.a)&&locate(last);
      if(!final||!first.mark()||!sameBinding(first,final)||!same(first.pos,final.pos)||first.frame!==final.frame){
        forgetPlaque(held);
        return null;
      }
      // A genuine same body can be reattached under another verified S
      // without a generation change. Never carry the optional plaque run
      // across that boundary; its older safe retreat remains intact.
      if(matches(final,trace)&&trace.plaque!==null&&(!walk||trace.plaque.session!==s))forgetPlaque(trace.plaque);
      return Object.freeze({view:final,walk});
    }catch(error){forgetPlaque(held);throw error;}
  }
  function proof(a:View,last:Pose,reachedShelf:boolean,plaque:PlaqueRun|null=null):Trace{
    return Object.freeze({body:a.b,member:a.member,generation:a.generation,visit:a.a.visit,last,reachedShelf,plaque});
  }
  const plaqueTerrain=():PlaqueTerrain=>Object.freeze({grid:world.grid,fluid:world.fluid,physics:world.physics});
  const samePlaqueTerrain=(t:PlaqueTerrain)=>t.grid===world.grid&&t.fluid===world.fluid&&t.physics===world.physics;
  function plaqueDryCell(t:PlaqueTerrain,x:number,y:number):boolean{
    // Active original Windpass uses an 80×64 authored part of its 80² grid.
    if(x<0||y<0||x>=80||y>=64)return false;
    const cell=t.grid.fieldsAt(x,y),i=t.fluid.index(x,y);
    return cell.elev===Elevation.GROUND&&cell.base===BaseFluid.GRASS&&cell.floor===2&&cell.obj===0&&
      canEnter(null,cell,0)&&!t.grid.isSolidAt(x,y)&&t.fluid.elev[i]===cell.elev&&t.fluid.base[i]===cell.base&&
      t.fluid.solid[i]===0&&t.fluid.amountAt(x,y)===0;
  }
  function plaqueGround(a:View,t:PlaqueTerrain):boolean{
    try{
      const b=a.b,{x,y,z}=a.pos;
      if(!Number.isSafeInteger(a.frame)||a.frame<0||world.frame!==a.frame||!same(a.pos,b)||z!==0||
          !samePlaqueTerrain(t)||b.vz!==0||b.state!==BodyState.NORMAL||world.bodyStateOf(a.a.actorId)!==BodyState.NORMAL||
          b.carriedBy!==null||b.carrying!==null||b.radius!==RADIUS_PLAYER||!a.mark()||
          t.physics.groundZAt(x,y)!==0||!onDry(a.pos,b))return false;
      const cx=Math.floor(x),cy=Math.floor(y);
      for(let gy=cy-1;gy<=cy+1;gy++)for(let gx=cx-1;gx<=cx+1;gx++){
        const nx=Math.min(Math.max(x,gx),gx+1),ny=Math.min(Math.max(y,gy),gy+1);
        if(Math.hypot(x-nx,y-ny)<RADIUS_PLAYER&&!plaqueDryCell(t,gx,gy))return false;
      }
      return samePlaqueTerrain(t)&&world.frame===a.frame&&same(a.pos,b)&&a.mark();
    }catch{return false;}
  }
  function plaqueSightAt(a:View,p:PlaqueRun,x:number,y:number):boolean{
    // Only the already verified original board's own cell is masked; a
    // solid endpoint otherwise makes the original LOS helper skip the ray.
    try{
      return p.returnedFrame===null&&a.frame>p.departedFrame&&plaqueGround(a,p.terrain)&&
        !losBlocked(a.pos.x,a.pos.y,x+.5,y+.5,(cx,cy)=>(cx!==x||cy!==y)&&!plaqueDryCell(p.terrain,cx,cy))&&
        host.markerIsOriginal()&&world.frame===a.frame&&same(a.pos,a.b)&&a.mark();
    }catch{return false;}
  }
  function plaqueReadAt(a:View,p:PlaqueRun,x:number,y:number):boolean{
    // The first-read proof has exactly the old additional phase guard.
    return p.readFrame===null&&plaqueSightAt(a,p,x,y);
  }
  function plaqueReceiptAt(a:View,p:PlaqueRun|null){
    if(p===null||p.readFrame===null||p.returnedFrame===null||a.frame<p.returnedFrame||!plaqueGround(a,p.terrain))
      return null;
    try{
      if(!host.markerIsOriginal()||!a.mark()||world.frame!==a.frame||!same(a.pos,a.b))return null;
      return Object.freeze({departedFrame:p.departedFrame,readFrame:p.readFrame,
        returnedFrame:p.returnedFrame,durable:false as const});
    }catch{return null;}
  }
  function swept(start:Pose,finish:Pose,b:Body){
    // A step must fit inside one original run. To make the ninety-degree
    // turn, pass through the actual overlap rather than cutting a corner.
    if(!windows.some(w=>inside(start,w)&&inside(finish,w)))return false;
    const dist=Math.hypot(finish.x-start.x,finish.y-start.y);
    if(dist>MAX_INTENT)return false;
    const count=Math.max(1,Math.ceil(dist/.05));
    for(let i=0;i<=count;i++){
      const ratio=i/count;
      if(!onDry({x:start.x+(finish.x-start.x)*ratio,y:start.y+(finish.y-start.y)*ratio,z:0},b))return false;
    }
    return true;
  }
  return Object.freeze({
    move(s:S,input:unknown){
      if(running||!input||typeof input!=='object'||Array.isArray(input))return refused;
      running=true;
      try{
        const {x,y,z,tick,jump}=input as Partial<Parameters<RoomRuntime['applyMove']>[1]>;
        if(typeof x!=='number'||typeof y!=='number'||!Number.isFinite(x)||!Number.isFinite(y)||z!==0||
            typeof tick!=='number'||!Number.isSafeInteger(tick)||tick<0||jump===true)return refused;
        const state=begin(s,true);
        if(!state)return unavailable;
        const a=state.view,next=Object.freeze({x,y,z:0}),advance=state.walk;
        if(!swept(a.pos,next,a.b)||(!advance&&(!needsOriginalRetreat(a)||!retreatsAlongOriginalRun(a.pos,next))))return refused;
        if(advance)optedIn=a;
        if(!matches(a,trace))trace=at(a.pos,stand)?proof(a,a.pos,false):null;
        const original=trace;
        const terrain=advance&&original&&(original.plaque!==null||at(a.pos,stand))?plaqueTerrain():null;
        const startGround=terrain&&plaqueGround(a,terrain)?terrain:null;
        // Normal anti-cheat and native physical readback are still used.
        // No raw-transport-only effects, jump or unverified speed multiplier.
        const r=room.applyMove(a.a.actorId,{x,y,z:0,tick,speedMul:1});
        const b=locate(a.a);
        if(!b||!a.mark()||!sameBinding(a,b)||b.frame!==a.frame||
            (!same(a.pos,b.pos)&&(!r.allowed||!swept(a.pos,b.pos,a.b)||(!advance&&!retreatsAlongOriginalRun(a.pos,b.pos))))){
          trace=null;return unconfirmed;
        }
        if(!r.allowed)return Object.freeze({status:'windpass-original-walk-refused' as const,position:b.pos});
        if(original){
          let plaque=original.plaque;
          if(!startGround||!plaqueGround(b,startGround)||(plaque!==null&&!samePlaqueTerrain(plaque.terrain)))plaque=null;
          else if(!same(a.pos,b.pos)){
            if(at(a.pos,stand)&&!at(b.pos,stand)){
              // A genuine accepted departure starts a new loop; an older
              // shelf visit or read cannot be carried into this one.
              plaque=Object.freeze({session:s,terrain:startGround,departedFrame:b.frame,readFrame:null,returnedFrame:null});
            }else if(plaque!==null&&!at(a.pos,stand)&&at(b.pos,stand)){
              const readFrame=plaque.readFrame;
              plaque=readFrame!==null&&b.frame>readFrame?
                Object.freeze({...plaque,returnedFrame:b.frame}):null;
            }
          }
          trace=proof(b,b.pos,original.reachedShelf||at(b.pos,shelf),plaque);
        }
        if(at(b.pos,stand))actuallyWalked=null;
        else if(advance&&original&&!same(a.pos,b.pos))actuallyWalked=b;
        return Object.freeze({status:same(a.pos,b.pos)?'windpass-still-standing' as const:'windpass-original-step' as const,
          position:b.pos,frame:b.frame});
      }catch{trace=null;return unconfirmed;}finally{running=false;}
    },
    read(s:S){
      if(running)return unavailable;
      running=true;
      try{
        const before=begin(s,true);
        if(!before)return unavailable;
        const a=before.view;
        if(before.walk)optedIn=a;
        if(matches(a,trace)&&trace.reachedShelf&&at(a.pos,shelf)&&before.walk){
          const [x,y]=WINDPASS_SITES.loanDesk.at,t=world.grid.fieldsAt(x,y);
          if(t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&t.obj===516&&
              world.fluid.amountAt(x,y)===0&&host.markerIsOriginal()&&a.mark()&&world.frame===a.frame){
            const currentTrace=trace,p=currentTrace.plaque;
            let readableNotice=false;
            if(p!==null&&plaqueReadAt(a,p,x,y)){
              trace=proof(a,a.pos,currentTrace.reachedShelf,Object.freeze({...p,readFrame:a.frame}));
              readableNotice=true;
            }else if(p!==null&&p.readFrame!==null&&a.frame>=p.readFrame){
              // Read the sign again now, never replace the first-read frame.
              readableNotice=plaqueSightAt(a,p,x,y);
            }
            return Object.freeze({status:'own-bamboo-way-marker' as const,visit:a.a.visit,frame:a.frame,
              position:a.pos,marker:Object.freeze([x,y] as const),returnFoot:stand,loans:false as const,fixedChapter:false as const,
              ...(readableNotice?{wayNotice}: {})});
          }
        }
        const walkedBackToW0=at(a.pos,stand)&&matches(a,trace)&&trace.reachedShelf;
        const roundTrip=before.walk&&walkedBackToW0&&matches(a,trace)?plaqueReceiptAt(a,trace.plaque):null;
        return Object.freeze({status:'windpass-original-stand' as const,visit:a.a.visit,frame:a.frame,position:a.pos,
          walkedBackToW0,returnFoot:stand,...(roundTrip===null?{}:{ownPlaqueRoundTrip:roundTrip})});
      }catch{return unavailable;}finally{running=false;}
    },
    /** Descriptive own-foot view only. Unlike read(s), this never opts into a
     * frame, reads the sign for the first time, edits a trace or changes a
     * prior manual read/return record. Existing fail-closed authorization and
     * original committed-water verification (including its memo) still apply. */
    inspectOwn(s:S){
      if(running)return unavailable;
      running=true;
      try{
        const raw=SqliteDb.prototype.connection.call(store);
        const stamp=()=>{
          if(SqliteDb.prototype.connection.call(store)!==raw||readOriginalNodeSqliteNativeTransactionActive(raw)!==false||
              dawnCreekTransactionState(raw)!=='idle')return null;
          const data=raw.get('PRAGMA main.data_version',[])?.data_version,
            schema=raw.get('PRAGMA main.schema_version',[])?.schema_version,
            changes=raw.get('SELECT total_changes() AS observed',[])?.observed;
          const observedFrame=world.frame,observedTick=room.state.meta.tick;
          if(![data,schema,changes,observedFrame,observedTick].every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0))return null;
          return readOriginalNodeSqliteNativeTransactionActive(raw)===false&&dawnCreekTransactionState(raw)==='idle'?
            `${data}/${schema}/${changes}/${observedFrame}/${observedTick}`:null;
        };
        const before=stamp(),state=room.state,tick=state.meta.tick,frame=world.frame,terrain=plaqueTerrain(),
          oldTrace=trace,oldOptIn=optedIn,oldWalk=actuallyWalked;
        if(before===null||!Number.isSafeInteger(frame)||frame<0||!Number.isSafeInteger(tick)||tick<0)return unavailable;
        const a=externalSeat(s),first=a&&locate(a);
        // A positive display uses only the existing, current W1 permission.
        // Withdrawal still keeps the earlier manual safe-retreat path; it
        // need not return a new positive view.
        if(!first||!allowed(s,first.a))return unavailable;
        const latest=externalSeat(s),last=latest&&sameActor(latest,first.a)&&locate(latest);
        if(!last||!first.mark()||!sameBinding(first,last)||!same(first.pos,last.pos)||
            first.frame!==frame||last.frame!==frame)return unavailable;
        // The last explicit permission/session read was above. Run the
        // existing native verifier closures, then repeat local frame, trace,
        // terrain and physical facts after them, never a new authorization.
        const current=()=>{
          if(!nativeBoundary()||!first.mark()||!last.mark()||stamp()!==before)return false;
          const row=room.playerState(last.a.actorId);
          return !permanentFrameHold&&running&&trace===oldTrace&&optedIn===oldOptIn&&actuallyWalked===oldWalk&&
            room.state===state&&state.meta.tick===tick&&world.frame===frame&&samePlaqueTerrain(terrain)&&
            room.members.size===1&&room.members.get(last.a.actorId)===last.member&&last.member.connected&&
            world.physics.bodies.get(last.a.actorId)===last.b&&!!row&&same(row,last.pos)&&same(last.pos,last.b)&&
            onDry(last.pos,last.b);
        };
        if(!current())return unavailable;
        const settled=plaqueGround(last,terrain);
        const foot=settled?(at(last.pos,stand)?'w0-reference-foot' as const:
          at(last.pos,shelf)?'w1-reference-foot' as const:'original-corridor-reference' as const):
          'unconfirmed-foot' as const;
        // Only already recorded manual same-session hot history can be shown,
        // and even that needs the old current original marker/ground proof.
        // Absence is unconfirmed history, not an unfinished objective.
        // This also cannot prove continuous permission between manual calls.
        let priorManual:Readonly<{kind:'marker-history';departedFrame:number;readFrame:number;durable:false}>|
          Readonly<{kind:'return-history';departedFrame:number;readFrame:number;returnedFrame:number;durable:false}>|null=null;
        if(settled&&matches(last,oldTrace)&&oldTrace.reachedShelf){
          const p=oldTrace.plaque;
          if(p!==null&&p.session===s&&p.readFrame!==null&&Number.isSafeInteger(p.departedFrame)&&p.departedFrame>=0&&
              Number.isSafeInteger(p.readFrame)&&p.readFrame>p.departedFrame&&frame>=p.readFrame){
            const [x,y]=WINDPASS_SITES.loanDesk.at,t=world.grid.fieldsAt(x,y);
            if(foot==='w1-reference-foot'&&t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&t.obj===516&&
                world.fluid.amountAt(x,y)===0&&plaqueSightAt(last,p,x,y))
              priorManual=Object.freeze({kind:'marker-history',departedFrame:p.departedFrame,readFrame:p.readFrame,durable:false});
            else if(foot==='w0-reference-foot'&&p.returnedFrame!==null&&Number.isSafeInteger(p.returnedFrame)&&p.returnedFrame>p.readFrame){
              const previous=plaqueReceiptAt(last,p);
              if(previous!==null)priorManual=Object.freeze({kind:'return-history',...previous});
            }
          }
        }
        return current()?Object.freeze({status:'own-bamboo-local-inspection' as const,visit:last.a.visit,frame,
          position:last.pos,foot,priorManual,manualHistoryScope:'cache-current-hot-only' as const,
          readOnly:true as const,actionAuthorityProved:false as const,
          routeClearanceProved:false as const,publicEntry:false as const}):unavailable;
      }catch{return unavailable;}finally{running=false;}
    },
    held:()=>permanentFrameHold,
    advance(){
      if(running||permanentFrameHold)return false;
      if(!room.members.size){trace=null;optedIn=null;actuallyWalked=null;return true;}
      running=true;
      try{
        if(room.members.size!==1||!nativeBoundary()){
          if(trace)forgetPlaqueForMember(room.members.get(trace.member.userId));
          return false;
        }
        const member=room.members.values().next().value;
        const s=member?.connected?host.currentSessionOf(member.userId):null;
        if(s===null){forgetPlaqueForMember(member);return false;}
        const update=begin(s,true),before=update?.view;
        if(!update||!before||before.member!==member||!before.mark()){
          forgetPlaqueForMember(member);
          return false;
        }
        // A legal actor merely using original W0 gets no new scheduled
        // write. Losing W1 permission leaves frames only for the same body
        // that actually walked and is still off the original retreat foot.
        if(!optedIn||!sameBinding(before,optedIn)){optedIn=null;actuallyWalked=null;trace=null;return true;}
        if(!update.walk&&!needsOriginalRetreat(before))return true;
        // An empty, withdrawn or no-longer-known seat never ticks or wakes
        // this CLOSED-row private room. This is the real anti-cheat clock.
        frameVisit=before;
        return host.runNativeFrame(before.a,stopFrame,()=>{
          room.step(null);
          const after=locate(before.a);
          if(!after||!before.mark()||!sameBinding(before,after)||after.frame!==before.frame+1){
            stopFrame();return false;
          }
          if(!same(after.pos,before.pos))trace=null;
          else if(matches(after,trace)&&trace.plaque!==null&&!plaqueGround(after,trace.plaque.terrain))
            trace=proof(after,after.pos,trace.reachedShelf);
          return true;
        });
      }catch{if(frameVisit!==null)stopFrame();else trace=null;return false;}
      finally{frameVisit=null;running=false;}
    },
  });
}

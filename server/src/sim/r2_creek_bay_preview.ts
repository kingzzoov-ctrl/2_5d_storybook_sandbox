import { BaseFluid, CHUNK_SIZE, Elevation, packTile } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { losBlocked } from '../world/vision.ts';
import { FluidKind } from '../world/fluid.ts';
import { chunkKey } from '../world/chunk.ts';
import { WorldGrid } from '../world/grid.ts';
import {
  buildCreekBayHydraulicTerrain, CREEK_BAY_HYDRAULIC_MAP_VERSION, createCreekBayHydraulicTrial,
  readCreekBayHydraulicGauges, type CreekBayHydraulicTerrain, type HydraulicLevelSample,
} from '../world/chapters/creek_bay_hydraulics.ts';
import { CREEK_BAY_GRAYBOX } from '../world/chapters/creek_bay_graybox.ts';
import {
  buildCreekBayPreviewTerrain, CREEK_BAY_PREVIEW_MAP_VERSION, CREEK_BAY_WORKSHOP_BOARD, type CreekBayPreviewTerrain,
} from '../world/chapters/creek_bay_terrain.ts';
import { resolveR2NpcContact, type R2NpcContactSnapshot, type R2NpcContactTarget } from '../npc/r2_role_contact.ts';
import { createR2Ch01State, decideR2Ch01, R2_CH01_CHAPTER, r2Ch01PersonalOf, type R2Ch01Route } from '../quests/r2_ch01_progress.ts';
import { createR2FixedState, decideR2FixedQuest, R2_FIXED_CREEK_BAY_ID } from '../quests/r2_fixed_quest.ts';
import { WorldSim } from './world_sim.ts';
import {
  attachCreekBayCourier, reopenCreekBayCourier, withCreekBayCourierStations,
  type R2CreekBayCourierBacking, type R2CreekBayCourierDelivery, type R2CreekBayCourierTrip,
} from './r2_creek_bay_courier.ts';
import { planCreekPersonal, projectCreekPersonal, type R2CreekPersonalFact } from './r2_creek_bay_personal.ts';

/**
 * Explicitly in-process only. Does not construct RoomRuntime or install any
 * transport/registry, because even legacy join() grants its starting pack.
 * Reuses the engine's tile and movement APIs, not the legacy assembly or a
 * graph masquerading as collision. No game clock or production progress.
 * The @1 entry writes only private bulletin consent. Separately opted-in
 * @2 entries add captive hydraulics, custody, and own readback experiments.
 * The trusted installer owns the seats; these capabilities are not network
 * authentication, portable credentials, save handles, or client DTOs.
 */
export interface R2CreekBayPreviewOptions {
  readonly mode: 'in-process-preview';
  readonly backend: 'memory';
  readonly contentKey: string;
  readonly mapVersion: string;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}

const seatBrand: unique symbol = Symbol('r2-creek-bay-preview-seat');
export interface R2CreekBayPreviewSeat {
  readonly [seatBrand]: true;
}

const CONFIG_FIELDS = new Set(['mode', 'backend', 'contentKey', 'mapVersion', 'worldSaveId', 'saveEpoch', 'authorizedActors']);
const validKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[^a-zA-Z0-9._-]/.test(value);
const CAPACITY = 2;
const MAX_STEP_CELLS = 0.25;
const BOARD_REACH_CELLS = 2.5;
const WORKSHOP_APRON_RADIUS = 2;

function checkOptions(options: R2CreekBayPreviewOptions): void {
  if (!options || Object.keys(options).some(k => !CONFIG_FIELDS.has(k)) ||
      options.mode !== 'in-process-preview' || options.backend !== 'memory') {
    throw new Error('Creek Bay requires only explicitly opted-in in-process memory preview options');
  }
  if (options.contentKey !== CREEK_BAY_GRAYBOX.contentKey || options.mapVersion !== CREEK_BAY_PREVIEW_MAP_VERSION) {
    throw new Error('Unknown Creek Bay manifest or incompatible preview map');
  }
  checkMembers(options);
}

function checkMembers(options: Omit<R2CreekBayPreviewOptions, 'mode'>): void {
  if (!validKey(options.worldSaveId) || !validKey(options.saveEpoch)) throw new Error('Missing preview save identity');
  if (!Array.isArray(options.authorizedActors) || options.authorizedActors.length < 1 ||
      options.authorizedActors.length > CAPACITY ||
      [...options.authorizedActors].some(id => !validKey(id)) ||
      new Set(options.authorizedActors).size !== options.authorizedActors.length) {
    throw new Error('Preview requires one or two distinct, pre-authorized actors');
  }
}
type PreviewDenial = 'FOREIGN_SEAT' | 'INVALID_PROBE' | 'INVALID_ROUTE'
  | 'FIXED_BOARD_UNAVAILABLE' | 'FIXED_BOARD_OUT_OF_REACH' | 'FIXED_ACCEPT_REJECTED'
  | 'VALVE_OPERATOR_REQUIRED' | 'VALVE_ROUTE_REQUIRED' | 'VALVE_OUT_OF_REACH' | 'VALVE_TRIAL_ACTIVE'
  | 'VALVE_BASELINE_UNAVAILABLE' | 'VALVE_TRIAL_PHASE' | 'STALE_VALVE_TRIAL'
  | 'STALE_HYDRAULIC_HANDOFF' | 'INVALID_HYDRAULIC_REV' | 'HYDRAULIC_ALREADY_SUPPLIED'
  | 'D2_WATER_COMMISSIONER_REQUIRED' | 'D2_WATER_DELIVERY_REQUIRED' | 'D2_WATER_PREPARE_FAILED'
  | 'D2_STORY_ROUTE_UNAVAILABLE' | 'D2_PERSONAL_PICKUP_UNVERIFIED' | 'D2_PERSONAL_DELIVERY_REQUIRED'
  | 'D2_WITNESS_OUT_OF_REACH' | 'D2_WITNESS_WATER_UNAVAILABLE';
const denied = <R extends PreviewDenial>(reason: R) => ({ status: 'denied' as const, reason });

export function createR2CreekBayPreview(options: R2CreekBayPreviewOptions) {
  // Reject bad scope and options before constructing any engine objects.
  checkOptions(options);
  return buildPreview(options, buildCreekBayPreviewTerrain()).preview;
}

function buildPreview(options: Omit<R2CreekBayPreviewOptions, 'mode'> & {
  mode: R2CreekBayPreviewOptions['mode'] | HydraulicInstallOptions['mode'];
}, terrain: CreekBayPreviewTerrain, initialAmounts?: readonly number[]) {
  const scope = Object.freeze({
    contentKey: options.contentKey,
    mapVersion: options.mapVersion,
    worldSaveId: options.worldSaveId,
    saveEpoch: options.saveEpoch,
  });
  // Structured, R2-domain identity; never room_main, play, or a pathname.
  const roomId = JSON.stringify([options.mode === 'in-process-preview' ? 'r2-in-process-preview'
    : options.mode === 'in-process-courier-preview' ? 'r2-courier-preview'
    : options.mode === 'in-process-courier-water-preview' ? 'r2-courier-water-preview'
    : options.mode === 'in-process-courier-story-preview' ? 'r2-courier-story-preview' : 'r2-hydraulic-preview',
  scope.contentKey, scope.worldSaveId, scope.saveEpoch]);
  const inLayout = (x: number, y: number) => x >= 0 && x < terrain.width && y >= 0 && y < terrain.height;
  const world = new WorldSim({
    sizeCells: terrain.engineSize,
    roomId,
    seed: 0x7258,
    collision: true,
    mobs: false,
    wiring: false,
    camps: [],
    altars: [],
    archiveSink: null,
    regionAt: (x, y) => inLayout(x, y) ? CREEK_BAY_GRAYBOX.chapter : null,
    biomeAt: (x, y) => inLayout(x, y) ? 'MEADOW' : null,
  });
  // WorldSim's supported constructor is square; blocked cells outside the
  // 96x72 authored area remain real collision, never default empty ground.
  for (let y = 0; y < terrain.engineSize; y += 1) {
    for (let x = 0; x < terrain.engineSize; x += 1) {
      const i = y * terrain.engineSize + x;
      const tile = terrain.cells[i]!;
      world.setCell(x, y, tile);
      if (initialAmounts !== undefined) world.fluid.setCell(x, y, {
        base: tile.base, amount: initialAmounts[i] === 0 ? undefined : initialAmounts[i],
      });
    }
  }
  const chapter = { current: createR2Ch01State(scope) };
  let fixed = createR2FixedState(scope);
  const members = new Map<R2CreekBayPreviewSeat, string>();
  const seats = Object.freeze(options.authorizedActors.map((actorId, index) => {
    const seat: R2CreekBayPreviewSeat = Object.freeze({ [seatBrand]: true as const });
    const [x, y] = terrain.entry;
    world.addPlayer(actorId, x + 0.5 + index, y + 0.5);
    members.set(seat, actorId);
    return Object.freeze({ actorId, seat });
  }));

  // The board is the only supported contact. No invented occupant, timer,
  // inherited NPC roster, or recipient rights from the mere presence of it.
  const board = CREEK_BAY_WORKSHOP_BOARD;
  const workshop = CREEK_BAY_GRAYBOX.nodes.find(node => node.domain === 'public' && node.id === board.anchor);
  if (!workshop) throw new Error('Missing public workshop apron');
  const roster: R2NpcContactSnapshot = {
    people: [],
    seats: [{ roleId: board.roleId, actingPersonId: null, publishedBoardId: board.id }],
  };
  function locate(seat: R2CreekBayPreviewSeat) {
    const actorId = members.get(seat);
    if (actorId === undefined) return null;
    const position = world.playerPosition(actorId);
    if (position === null) return null;
    return { actorId, position };
  }

  function contactAt(memberPosition: { x: number; y: number }, target: R2NpcContactTarget) {
    const projection = resolveR2NpcContact(roster, target);
    if (projection.kind !== 'public-board' || projection.boardId !== board.id) {
      return { status: 'unavailable' as const, reason: projection.kind === 'unavailable' ? projection.reason : 'no-live-contact' };
    }
    if (world.blockAt(board.at[0], board.at[1]) !== board.obj) {
      return { status: 'unavailable' as const, reason: 'board-unavailable' };
    }
    const position = { x: board.at[0] + 0.5, y: board.at[1] + 0.5 };
    return {
      status: 'located' as const,
      contact: projection,
      anchorId: board.anchor,
      position,
      // Proximity from the real body is a read hint, not an action permission.
      nearby: Math.hypot(memberPosition.x - position.x, memberPosition.y - position.y) <= BOARD_REACH_CELLS,
    };
  }

  function projectFixed(actorId: string) {
    const own = fixed.players.get(actorId);
    return own
      ? { status: 'accepted' as const, questId: R2_FIXED_CREEK_BAY_ID, route: own.route }
      : { status: 'available' as const, questId: R2_FIXED_CREEK_BAY_ID };
  }

  const preview = {
    scope,
    roomId,
    /** Issuance for the trusted in-process installer, never a client view. */
    seats,
    view(seat: R2CreekBayPreviewSeat) {
      const member = locate(seat);
      if (member === null) return denied('FOREIGN_SEAT');
      const personal = r2Ch01PersonalOf(chapter.current, member.actorId);
      return {
        status: 'view' as const,
        actorId: member.actorId,
        position: member.position,
        public: { ...chapter.current.public },
        personal: {
          preparedRoutes: [...personal.preparedRoutes],
          contributedRoutes: [...personal.contributedRoutes],
          witnessedMinimum: personal.witnessedMinimum,
        },
        fixedQuest: projectFixed(member.actorId),
        // An individual's initial guide is not gated by a shared service.
        guide: { status: 'on-ramp' as const, contactRoleId: board.roleId, contactAnchorId: board.anchor },
        available: { waterCompletion: false as const, economy: false as const, claim: false as const },
      };
    },
    terrain(seat: R2CreekBayPreviewSeat) {
      if (locate(seat) === null) return denied('FOREIGN_SEAT');
      return {
        status: 'terrain' as const, width: terrain.width, height: terrain.height, engineSize: terrain.engineSize,
        // WorldSim.terrainChunks exposes its live Uint32Array; never forward it.
        chunks: world.terrainChunks().map(chunk => ({ ...chunk, tiles: chunk.tiles.slice() })),
      };
    },
    /**
     * Bounded positional probe for in-process engineering checks.
     * Does not implement authentication, rate control, jump or tick advance.
     */
    move(seat: R2CreekBayPreviewSeat, dx: number, dy: number) {
      const member = locate(seat);
      if (member === null) return denied('FOREIGN_SEAT');
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > MAX_STEP_CELLS) {
        return denied('INVALID_PROBE');
      }
      const moved = world.applyPlayerMove(member.actorId, member.position.x + dx, member.position.y + dy);
      return {
        status: moved ? 'moved' as const : 'blocked' as const,
        position: world.playerPosition(member.actorId)!,
      };
    },
    contact(seat: R2CreekBayPreviewSeat, target: R2NpcContactTarget) {
      const member = locate(seat);
      return member === null ? denied('FOREIGN_SEAT') : contactAt(member.position, target);
    },
    /** Preview consent, not a P0/P1 observation or an attestation of physical work. */
    acceptFixedCh01(seat: R2CreekBayPreviewSeat, route: R2Ch01Route) {
      const member = locate(seat);
      if (member === null) return denied('FOREIGN_SEAT');
      if (route !== 'repair' && route !== 'courier' && route !== 'ecology') return denied('INVALID_ROUTE');
      const advertised = contactAt(member.position, { kind: 'role', id: board.roleId });
      if (advertised.status !== 'located') return denied('FIXED_BOARD_UNAVAILABLE');
      // Use the real seat body on the board's authored dry, unobstructed
      // 5x5 apron. This static preview cannot move the board or build walls;
      // this is deliberately not a reusable production visibility/permission rule.
      if (!advertised.nearby || member.position.z !== 0
        || Math.abs(Math.floor(member.position.x) - workshop.at[0]) > WORKSHOP_APRON_RADIUS
        || Math.abs(Math.floor(member.position.y) - workshop.at[1]) > WORKSHOP_APRON_RADIUS) {
        return denied('FIXED_BOARD_OUT_OF_REACH');
      }
      const quest = { source: 'fixed', id: R2_FIXED_CREEK_BAY_ID } as const;
      const action = { kind: 'accept', route } as const;
      const requestId = 'preview-bulletin-accept';
      const actorId = member.actorId;
      const accepted = decideR2FixedQuest(fixed, { scope, quest, requestId, action }, {
        actorId, authorized: true, compatibleMaps: [scope.mapVersion], chapter: chapter.current,
        proof: { id: requestId, scope, actorId, requestId, fixedQuestId: quest.id, action },
      });
      if (accepted.status === 'denied') return denied('FIXED_ACCEPT_REJECTED');
      fixed = accepted.state;
      return {
        status: accepted.status === 'recorded' ? 'accepted' as const : 'unchanged' as const,
        fixedQuest: projectFixed(actorId),
      };
    },
  };
  return {
    preview, locate, projectFixed, world, chapter, publicState: () => chapter.current.public,
    personalView: (actorId: string) => projectCreekPersonal(fixed, actorId),
    applyCourierPersonal(actorId: string, fact: R2CreekPersonalFact) {
      const proposal = planCreekPersonal(scope, fixed, chapter.current, actorId, fact);
      if (proposal.status !== 'recorded') return proposal;
      // Both verified private projections are ready. No callbacks or await
      // can expose one projection without the other.
      fixed = proposal.fixed;
      chapter.current = proposal.chapter;
      return { status: 'recorded' as const };
    },
  };
}

/** Only the trusted in-process installer supplies these roles. A route
 * consent, seat, or read-only meter view alone never grants valve access. */
export interface R2CreekBayHydraulicPreviewOptions extends Omit<R2CreekBayPreviewOptions, 'mode'> {
  readonly mode: 'in-process-hydraulic-preview';
  readonly hydraulicOperators: readonly string[];
}
export interface R2CreekBayCourierPreviewOptions extends Omit<R2CreekBayHydraulicPreviewOptions, 'mode'> {
  readonly mode: 'in-process-courier-preview';
}
export interface R2CreekBayCourierWaterOptions extends Omit<R2CreekBayHydraulicPreviewOptions, 'mode'> {
  readonly mode: 'in-process-courier-water-preview';
  /** A subset of the trusted installer-approved hydraulic operators. */
  readonly waterPublishers: readonly string[];
}
export interface R2CreekBayCourierStoryOptions extends Omit<R2CreekBayCourierWaterOptions, 'mode'> {
  readonly mode: 'in-process-courier-story-preview';
}
type WaterInstallOptions = R2CreekBayCourierWaterOptions | R2CreekBayCourierStoryOptions;
type HydraulicInstallOptions = R2CreekBayHydraulicPreviewOptions | R2CreekBayCourierPreviewOptions | WaterInstallOptions;
const HYDRAULIC_FIELDS = new Set([...CONFIG_FIELDS, 'hydraulicOperators']);
const COMMISSION_FIELDS = new Set([...HYDRAULIC_FIELDS, 'waterPublishers']);
const trialBrand: unique symbol = Symbol('r2-creek-bay-valve-trial');
export interface R2CreekBayValveTrial {
  readonly [trialBrand]: true;
}

const handoffBrand: unique symbol = Symbol('r2-creek-bay-hydraulic-handoff');
/** Local object identity, not a proof DTO or permission to set minimumSupply. */
export interface R2CreekBayHydraulicHandoff {
  readonly [handoffBrand]: true;
}

type HydraulicTrial = NonNullable<ReturnType<typeof createCreekBayHydraulicTrial>>;
type TrialDiagnostic = ReturnType<HydraulicTrial['diagnostic']>;
type HydraulicHandoffResult =
  | ReturnType<typeof denied<PreviewDenial>>
  | { readonly status: 'refresh'; readonly reason: 'STALE_PUBLIC_REV'; readonly currentPublicRev: number }
  | {
      readonly status: 'hydraulic-ready';
      readonly handoff: R2CreekBayHydraulicHandoff;
      readonly scope: R2CreekBayPreviewOptionsScope;
      readonly chapter: typeof R2_CH01_CHAPTER;
      readonly route: R2Ch01Route;
      readonly expectedPublicRev: number;
      readonly installedGauges: ReturnType<typeof readCreekBayHydraulicGauges>;
      readonly sourceTransfer: NonNullable<TrialDiagnostic['sourceTransfer']>;
      readonly downstreamTransfer: NonNullable<TrialDiagnostic['downstreamTransfer']>;
      readonly stableSamples: readonly HydraulicLevelSample[];
      readonly totalMilli: number;
      readonly pending: 'route-proof-and-atomic-world-apply';
    };

type R2CreekBayPreviewOptionsScope = Pick<R2CreekBayPreviewOptions,
  'contentKey' | 'mapVersion' | 'worldSaveId' | 'saveEpoch'>;

/** Given only to the trusted assembler. The seat-facing preview never carries
 * this authority. The eventual room transaction must independently establish
 * real work and apply the world change, then adjudicate #724/#729 separately. */
export interface R2CreekBayHydraulicHandoffIssuer {
  issue(seat: R2CreekBayPreviewSeat, trial: R2CreekBayValveTrial, expectedPublicRev: number): HydraulicHandoffResult;
  read(seat: R2CreekBayPreviewSeat, handoff: R2CreekBayHydraulicHandoff, expectedPublicRev: number): HydraulicHandoffResult;
}

export function createR2CreekBayHydraulicPreview(
  options: R2CreekBayHydraulicPreviewOptions,
  installHandoffIssuer?: (issuer: R2CreekBayHydraulicHandoffIssuer) => void,
) {
  if (installHandoffIssuer !== undefined && typeof installHandoffIssuer !== 'function') {
    throw new Error('Hydraulic handoff issuer must be installed by the in-process assembler');
  }
  checkHydraulicInstall(options, 'in-process-hydraulic-preview');
  return assembleHydraulicPreview(options, buildCreekBayHydraulicTerrain(), installHandoffIssuer).api;
}

/** The trusted installer owns a previously staged dedicated store. This
 * variant cannot expose its connection or the optional hydraulic issuer. */
export function createR2CreekBayCourierPreview(
  options: R2CreekBayCourierPreviewOptions, backing: R2CreekBayCourierBacking,
) {
  checkHydraulicInstall(options, 'in-process-courier-preview');
  const terrain = withCreekBayCourierStations(buildCreekBayHydraulicTerrain());
  const { worldSaveId, saveEpoch, contentKey, mapVersion } = options;
  // Complete read-only store/actor validation before constructing any bodies or
  // giving out capabilities. Failed installation does not close caller storage.
  const store = reopenCreekBayCourier(backing, { worldSaveId, saveEpoch, contentKey, mapVersion }, options.authorizedActors);
  const { api, world, projectFixed } = assembleHydraulicPreview(options, terrain);
  const courier = attachCreekBayCourier(world, api.seats, actorId => {
    const chosen = projectFixed(actorId);
    return chosen.status === 'accepted' && chosen.route === 'courier';
  }, store);
  return withCourierApi(api, courier);
}

function withCourierApi(api: ReturnType<typeof assembleHydraulicPreview>['api'], courier: ReturnType<typeof attachCreekBayCourier>) {
  return {
    ...api, ...courier.api,
    move(seat: R2CreekBayPreviewSeat, dx: number, dy: number) {
      const result = api.move(seat, dx, dy);
      courier.afterMove(seat);
      return result;
    },
  };
}

type CommissionReceipt = { readonly currentPublicRev: number; readonly minimumSupply: true };
type CommissionResult = Exclude<HydraulicHandoffResult, { readonly status: 'hydraulic-ready' }> |
  ({ readonly status: 'commissioned' | 'replayed' } & CommissionReceipt);
export interface R2CreekBayWaterCommissioner extends R2CreekBayHydraulicHandoffIssuer {
  commission(seat: R2CreekBayPreviewSeat, handoff: R2CreekBayHydraulicHandoff, expectedPublicRev: number): CommissionResult;
}
interface WaterCommissionPolicy {
  readonly publishers: ReadonlySet<string>;
  readDelivery(seat: R2CreekBayPreviewSeat, publicRev: number): R2CreekBayCourierDelivery | null;
}

/** Separate in-process-only owner opt-in. The returned seats do not carry
 * commission authority; the trusted installer receives a scoped controller. */
export function createR2CreekBayCourierWaterPreview(
  options: R2CreekBayCourierWaterOptions, backing: R2CreekBayCourierBacking,
  installCommissioner: (controller: R2CreekBayWaterCommissioner) => void,
) {
  return assembleCourierWater(options, 'in-process-courier-water-preview', backing, installCommissioner).api;
}

/** Explicit separate story rehearsal. Only actual #742 custody and an own
 * read at the installed #746 water can advance one's private D2 rehearsal. */
export function createR2CreekBayCourierStoryPreview(
  options: R2CreekBayCourierStoryOptions, backing: R2CreekBayCourierBacking,
  installCommissioner: (controller: R2CreekBayWaterCommissioner) => void,
) {
  const { api, assembled, courier } = assembleCourierWater(options, 'in-process-courier-story-preview', backing, installCommissioner);
  function deliveryAtReturn(seat: R2CreekBayPreviewSeat, actorId: string) {
    const delivered = courier.readPersonalDelivery(seat);
    if (delivered === null || delivered.actorId !== actorId || delivered.scope.chapter !== R2_CH01_CHAPTER ||
        delivered.scope.worldSaveId !== api.scope.worldSaveId || delivered.scope.saveEpoch !== api.scope.saveEpoch ||
        delivered.scope.contentKey !== api.scope.contentKey || delivered.scope.mapVersion !== api.scope.mapVersion) return null;
    return {
      pickupRequestId: delivered.requestId, receiptKey: delivered.receiptKey,
      mode: delivered.minimumSupplyAtDelivery ? 'equivalent' as const : 'original' as const,
    };
  }
  return {
    ...api,
    view(seat: R2CreekBayPreviewSeat) {
      const current = api.view(seat);
      return current.status === 'view' ? { ...current, courierStory: assembled.personalView(current.actorId) } : current;
    },
    acceptFixedCh01(seat: R2CreekBayPreviewSeat, route: R2Ch01Route) {
      if (assembled.locate(seat) === null) return denied('FOREIGN_SEAT');
      if (route !== 'courier') return denied('D2_STORY_ROUTE_UNAVAILABLE');
      return api.acceptFixedCh01(seat, route);
    },
    beginCourierTrip(seat: R2CreekBayPreviewSeat) {
      const result = api.beginCourierTrip(seat);
      if (result.status !== 'carrying') return result;
      const picked = courier.readPersonalPickup(seat, result.trip);
      if (picked !== null) {
        const decided = assembled.applyCourierPersonal(picked.actorId, { kind: 'prepare', pickupRequestId: picked.pickupRequestId });
        if (decided.status !== 'denied') return result;
      }
      // No DB write at pickup. An unusable rehearsal cannot consume the bag
      // or strand its owner with an unpreparable but active trip.
      api.cancelCourierTrip(seat, result.trip);
      return denied('D2_PERSONAL_PICKUP_UNVERIFIED');
    },
    receiveCourierTrip(seat: R2CreekBayPreviewSeat, trip: R2CreekBayCourierTrip) {
      if (assembled.locate(seat) === null) return denied('FOREIGN_SEAT');
      if (!courier.atPersonalReturn(seat)) return denied('D2_WITNESS_OUT_OF_REACH');
      return api.receiveCourierTrip(seat, trip);
    },
    recordCourierWork(seat: R2CreekBayPreviewSeat) {
      const member = assembled.locate(seat);
      if (member === null) return denied('FOREIGN_SEAT');
      if (!courier.atPersonalReturn(seat)) return denied('D2_WITNESS_OUT_OF_REACH');
      const done = deliveryAtReturn(seat, member.actorId);
      if (done === null) return denied('D2_PERSONAL_DELIVERY_REQUIRED');
      const recorded = assembled.applyCourierPersonal(member.actorId, { kind: 'work', ...done });
      return recorded.status === 'denied' ? recorded : { ...recorded, mode: done.mode };
    },
    witnessCourierMinimum(seat: R2CreekBayPreviewSeat) {
      const member = assembled.locate(seat);
      if (member === null) return denied('FOREIGN_SEAT');
      if (!courier.atPersonalReturn(seat)) return denied('D2_WITNESS_OUT_OF_REACH');
      const done = deliveryAtReturn(seat, member.actorId);
      if (done === null) return denied('D2_PERSONAL_DELIVERY_REQUIRED');
      const observed = assembled.readObservedSupply(seat);
      if (observed === null) return denied('D2_WITNESS_WATER_UNAVAILABLE');
      const recorded = assembled.applyCourierPersonal(member.actorId, {
        kind: 'witness', ...done, installedPublicRev: observed.publicRev,
      });
      return recorded.status === 'denied' ? recorded : { ...recorded, ...observed };
    },
  };
}

function assembleCourierWater(
  options: WaterInstallOptions, mode: WaterInstallOptions['mode'], backing: R2CreekBayCourierBacking,
  installCommissioner: (controller: R2CreekBayWaterCommissioner) => void,
) {
  if (typeof installCommissioner !== 'function') throw new Error('Missing trusted D2 water commissioner installer');
  checkHydraulicInstall(options, mode);
  if (!Array.isArray(options.waterPublishers) || options.waterPublishers.length === 0 ||
      [...options.waterPublishers].some(id => !options.hydraulicOperators.includes(id)) ||
      new Set(options.waterPublishers).size !== options.waterPublishers.length) {
    throw new Error('D2 water needs distinct explicitly authorized hydraulic operators');
  }
  const terrain = withCreekBayCourierStations(buildCreekBayHydraulicTerrain());
  const { worldSaveId, saveEpoch, contentKey, mapVersion } = options;
  const store = reopenCreekBayCourier(backing, { worldSaveId, saveEpoch, contentKey, mapVersion }, options.authorizedActors);
  let courier: ReturnType<typeof attachCreekBayCourier> | undefined;
  const policy = { publishers: new Set(options.waterPublishers),
    readDelivery: (seat: R2CreekBayPreviewSeat, rev: number) => courier?.readDelivery(seat, rev) ?? null };
  const assembled = assembleHydraulicPreview(options, terrain, undefined, policy);
  courier = attachCreekBayCourier(assembled.world, assembled.api.seats, actorId => {
    const selected = assembled.projectFixed(actorId);
    return selected.status === 'accepted' && selected.route === 'courier';
  }, store, assembled.publicState);
  installCommissioner(assembled.commissioner);
  return { api: withCourierApi(assembled.api, courier), assembled, courier };
}

function checkHydraulicInstall(options: HydraulicInstallOptions, mode: HydraulicInstallOptions['mode']) {
  const fields = mode === 'in-process-courier-water-preview' || mode === 'in-process-courier-story-preview'
    ? COMMISSION_FIELDS : HYDRAULIC_FIELDS;
  if (options === null || typeof options !== 'object' || Object.keys(options).length !== fields.size ||
      [...fields].some(k => !Object.hasOwn(options, k)) ||
      options.mode !== mode || options.backend !== 'memory') {
    throw new Error('Hydraulics requires its explicit in-process memory preview');
  }
  if (options.contentKey !== CREEK_BAY_GRAYBOX.contentKey || options.mapVersion !== CREEK_BAY_HYDRAULIC_MAP_VERSION) {
    throw new Error('Incompatible Creek Bay hydraulic map');
  }
  checkMembers(options);
  if (!Array.isArray(options.hydraulicOperators) || options.hydraulicOperators.length < 1 ||
      [...options.hydraulicOperators].some(id => !options.authorizedActors.includes(id)) ||
      new Set(options.hydraulicOperators).size !== options.hydraulicOperators.length) {
    throw new Error('Hydraulics requires distinct explicitly installed operator seats');
  }
}

function assembleHydraulicPreview(
  options: HydraulicInstallOptions, terrain: CreekBayHydraulicTerrain,
  installHandoffIssuer?: (issuer: R2CreekBayHydraulicHandoffIssuer) => void,
  commissionPolicy?: WaterCommissionPolicy,
) {
  const operators = new Set(options.hydraulicOperators);
  const { preview, world, locate, projectFixed, publicState, chapter, applyCourierPersonal, personalView } =
    buildPreview(options, terrain, terrain.initialAmounts);
  const installsPersonalWater = options.mode === 'in-process-courier-story-preview';
  type Active = {
    readonly handle: R2CreekBayValveTrial;
    readonly route: R2Ch01Route;
    readonly engine: HydraulicTrial;
    readonly startPublicRev: number;
    readonly delivery: R2CreekBayCourierDelivery | null;
    handoff: R2CreekBayHydraulicHandoff | null;
  };
  // These are private trials on independent clones, not concurrent active
  // world valves. Neither gains a way to publish to the live world.
  const trials = new Map<R2CreekBayPreviewSeat, Active>();
  let publishedWater: {
    readonly grid: WorldSim['grid']; readonly field: WorldSim['fluid'];
    readonly publicRev: number; readonly gauges: ReturnType<typeof readCreekBayHydraulicGauges>;
  } | null = null;
  let commissioned = new Map<R2CreekBayHydraulicHandoff, {
    readonly seat: R2CreekBayPreviewSeat; readonly expectedPublicRev: number; readonly receipt: CommissionReceipt;
  }>();
  function currentDelivery(seat: R2CreekBayPreviewSeat, actorId: string, rev: number) {
    if (!commissionPolicy?.publishers.has(actorId)) return null;
    const fact = commissionPolicy.readDelivery(seat, rev);
    return fact?.actorId === actorId && fact.publicRev === rev && fact.scope.chapter === R2_CH01_CHAPTER &&
      fact.scope.worldSaveId === preview.scope.worldSaveId && fact.scope.saveEpoch === preview.scope.saveEpoch &&
      fact.scope.mapVersion === preview.scope.mapVersion && fact.scope.contentKey === preview.scope.contentKey ? fact : null;
  }
  const control = (route: R2Ch01Route) => CREEK_BAY_GRAYBOX.water.routes.find(r => r.id === route);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < terrain.width && y < terrain.height;
  function atDryControl(position: { x: number; y: number; z: number }, route: R2Ch01Route) {
    const target = control(route);
    const node = CREEK_BAY_GRAYBOX.nodes.find(n => n.domain === 'public' && n.id === target?.operatingNode);
    if (!target || !node || position.z !== 0 || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return false;
    const px = Math.floor(position.x), py = Math.floor(position.y);
    const [dx, dy] = target.device;
    const dry = (x: number, y: number) => {
      if (!inside(x, y)) return false;
      const tile = world.grid.fieldsAt(x, y);
      return tile.elev === Elevation.GROUND && tile.base === BaseFluid.GRASS && tile.floor === 2 &&
        tile.obj === 0 && world.fluid.amountAt(x, y) === 0;
    };
    return dry(px, py) && dry(dx, dy) &&
      Math.abs(px - node.at[0]) <= 2 && Math.abs(py - node.at[1]) <= 2 &&
      Math.hypot(position.x - dx - 0.5, position.y - dy - 0.5) <= 2.5 &&
      !losBlocked(position.x, position.y, dx + 0.5, dy + 0.5,
        (x, y) => !inside(x, y) || isSolidObj(world.blockAt(x, y)));
  }
  function owned(seat: R2CreekBayPreviewSeat, handle: R2CreekBayValveTrial) {
    const member = locate(seat);
    if (member === null) return denied('FOREIGN_SEAT');
    const active = trials.get(seat);
    if (active === undefined || active.handle !== handle) return denied('STALE_VALVE_TRIAL');
    return { status: 'owned' as const, active, member };
  }
  function atTrial(seat: R2CreekBayPreviewSeat, handle: R2CreekBayValveTrial) {
    const owner = owned(seat, handle);
    if (owner.status === 'denied') return owner;
    if (!atDryControl(owner.member.position, owner.active.route)) {
      trials.delete(seat);
      return denied('VALVE_OUT_OF_REACH');
    }
    return owner;
  }
  const trialView = (active: Active) => ({ status: 'trial' as const, hydraulic: active.engine.read() });

  // Compare the actual installed projection, not a copy supplied by a caller.
  // @2 is static today. This is a non-writing baseline guard, not a replay of
  // the candidate or a substitute for a future geometry/work transaction.
  const baselinePacked = terrain.cells.map(packTile);
  function baselineStillInstalled() {
    const { fluid, grid } = world;
    const side = terrain.engineSize;
    if (fluid.width !== side || fluid.height !== side || fluid.pendingObj.length !== 0 ||
        fluid.totalConsumedByPhase !== 0 || fluid.totalConsumedLava !== 0) return false;
    return terrain.initialAmounts.every((amount, i) => {
      const x = i % side, y = Math.floor(i / side), tile = terrain.cells[i]!;
      return grid.cellAt(x, y) === baselinePacked[i] && fluid.amountAt(x, y) === amount &&
        (commissionPolicy === undefined || !grid.poweredAt(x, y)) &&
        fluid.elev[i] === tile.elev && fluid.base[i] === tile.base &&
        fluid.solid[i] === (grid.isSolidAt(x, y) ? 1 : 0) &&
        (amount === 0 || fluid.kindAt(x, y) === FluidKind.WATER);
    });
  }

  function handoffRead(
    seat: R2CreekBayPreviewSeat, active: Active, actorId: string, expectedPublicRev: number,
  ): HydraulicHandoffResult {
    if (!Number.isSafeInteger(expectedPublicRev) || expectedPublicRev < 0) return denied('INVALID_HYDRAULIC_REV');
    const current = publicState();
    if (current.publicRev !== active.startPublicRev) trials.delete(seat);
    if (expectedPublicRev !== current.publicRev || current.publicRev !== active.startPublicRev) {
      return { status: 'refresh', reason: 'STALE_PUBLIC_REV', currentPublicRev: current.publicRev };
    }
    if (current.minimumSupply) {
      trials.delete(seat);
      return denied('HYDRAULIC_ALREADY_SUPPLIED');
    }
    if (!operators.has(actorId)) {
      trials.delete(seat);
      return denied('VALVE_OPERATOR_REQUIRED');
    }
    const chosen = projectFixed(actorId);
    if (chosen.status !== 'accepted' || chosen.route !== active.route) {
      trials.delete(seat);
      return denied('VALVE_ROUTE_REQUIRED');
    }
    if (commissionPolicy !== undefined) {
      if (!commissionPolicy.publishers.has(actorId)) return denied('D2_WATER_COMMISSIONER_REQUIRED');
      if (active.route !== 'courier' || active.delivery === null ||
          currentDelivery(seat, actorId, current.publicRev) !== active.delivery) return denied('D2_WATER_DELIVERY_REQUIRED');
    }
    const trace = active.engine.diagnostic();
    if (trace.status !== 'observed' || trace.sourceTransfer === null ||
        trace.downstreamTransfer === null || trace.stableSamples.length !== 3) return denied('VALVE_TRIAL_PHASE');
    if (!baselineStillInstalled()) {
      trials.delete(seat);
      return denied('VALVE_BASELINE_UNAVAILABLE');
    }
    active.handoff ??= Object.freeze({ [handoffBrand]: true as const });
    return {
      status: 'hydraulic-ready', handoff: active.handoff, scope: preview.scope, chapter: R2_CH01_CHAPTER,
      route: active.route, expectedPublicRev, installedGauges: readCreekBayHydraulicGauges(world.fluid),
      sourceTransfer: trace.sourceTransfer, downstreamTransfer: trace.downstreamTransfer,
      stableSamples: trace.stableSamples, totalMilli: trace.totalMilli,
      pending: 'route-proof-and-atomic-world-apply',
    };
  }

  function prepareWorldImage(active: Active) {
    const solved = active.engine.cloneObservedCandidate();
    const side = terrain.engineSize;
    if (solved === null || solved.scope.route !== 'courier' ||
        solved.scope.worldSaveId !== preview.scope.worldSaveId || solved.scope.saveEpoch !== preview.scope.saveEpoch ||
        solved.scope.mapVersion !== preview.scope.mapVersion || solved.scope.contentKey !== preview.scope.contentKey ||
        solved.gates.length !== 2 || solved.field.width !== side || solved.field.height !== side ||
        solved.field.pendingObj.length !== 0 || solved.field.total() !== terrain.initialAmounts.reduce((a, b) => a + b, 0)) return null;

    // All writes here are to a new Grid / touched chunk clones. Untouched
    // chunks retain their original arrays. Power is off in this preview and
    // rechecked by baselineStillInstalled, not silently dropped in a live room.
    const grid = new WorldGrid();
    for (const [key, chunk] of world.grid.chunks) grid.chunks.set(key, chunk);
    const seen = new Set<string>();
    for (const gate of solved.gates) {
      const [x, y] = gate.at;
      const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE);
      const key = chunkKey(cx, cy);
      const old = world.grid.getChunk(cx, cy);
      if (!inside(x, y) || !old || seen.has(key) || world.grid.cellAt(x, y) !== packTile(gate.before) ||
          gate.before.obj !== 351 || gate.before.elev !== Elevation.DEEP || gate.before.base !== BaseFluid.ROCK ||
          gate.after.obj !== 0 || gate.after.elev !== gate.before.elev || gate.after.base !== BaseFluid.SHALLOW_WATER ||
          gate.after.floor !== gate.before.floor || gate.after.wire !== gate.before.wire || gate.after.meta !== gate.before.meta) return null;
      const next = old.clone();
      next.setPacked(x - cx * CHUNK_SIZE, y - cy * CHUNK_SIZE, packTile(gate.after));
      grid.chunks.set(key, next);
      seen.add(key);
    }
    for (let i = 0; i < terrain.cells.length; i += 1) {
      const x = i % side, y = Math.floor(i / side), tile = grid.fieldsAt(x, y);
      if (solved.field.elev[i] !== tile.elev || solved.field.base[i] !== tile.base ||
          solved.field.solid[i] !== (grid.isSolidAt(x, y) ? 1 : 0)) return null;
    }
    return { grid, field: solved.field };
  }

  const issuer: R2CreekBayHydraulicHandoffIssuer = {
    issue(seat, trial, expectedPublicRev) {
      const owner = atTrial(seat, trial);
      return owner.status === 'denied' ? owner : handoffRead(seat, owner.active, owner.member.actorId, expectedPublicRev);
    },
    read(seat, handoff, expectedPublicRev) {
      if (locate(seat) === null) return denied('FOREIGN_SEAT');
      const active = trials.get(seat);
      if (!active || active.handoff === null || active.handoff !== handoff) return denied('STALE_HYDRAULIC_HANDOFF');
      const owner = atTrial(seat, active.handle);
      return owner.status === 'denied' ? owner : handoffRead(seat, owner.active, owner.member.actorId, expectedPublicRev);
    },
  };
  if (installHandoffIssuer !== undefined) installHandoffIssuer(Object.freeze(issuer));

  const commissioner: R2CreekBayWaterCommissioner = Object.freeze({
    ...issuer,
    commission(seat: R2CreekBayPreviewSeat, handoff: R2CreekBayHydraulicHandoff, expectedPublicRev: number): CommissionResult {
      const member = locate(seat);
      if (member === null) return denied('FOREIGN_SEAT');
      if (!Number.isSafeInteger(expectedPublicRev) || expectedPublicRev < 0) return denied('INVALID_HYDRAULIC_REV');
      if (!commissionPolicy?.publishers.has(member.actorId)) return denied('D2_WATER_COMMISSIONER_REQUIRED');
      const once = commissioned.get(handoff);
      if (once !== undefined) {
        if (once.seat !== seat) return denied('STALE_HYDRAULIC_HANDOFF');
        if (expectedPublicRev === once.expectedPublicRev) return { status: 'replayed', ...once.receipt };
        return { status: 'refresh', reason: 'STALE_PUBLIC_REV', currentPublicRev: publicState().publicRev };
      }
      const active = trials.get(seat);
      if (!active || active.handoff === null || active.handoff !== handoff) return denied('STALE_HYDRAULIC_HANDOFF');
      const current = publicState();
      if (active.startPublicRev !== current.publicRev || expectedPublicRev !== current.publicRev) {
        return { status: 'refresh', reason: 'STALE_PUBLIC_REV', currentPublicRev: current.publicRev };
      }
      if (!atDryControl(member.position, 'courier')) return denied('VALVE_OUT_OF_REACH');
      const ready = handoffRead(seat, active, member.actorId, expectedPublicRev);
      if (ready.status !== 'hydraulic-ready') return ready;
      if (active.route !== 'courier' || active.delivery === null) return denied('D2_WATER_DELIVERY_REQUIRED');
      const image = prepareWorldImage(active);
      if (image === null) return denied('D2_WATER_PREPARE_FAILED');
      const decision = decideR2Ch01(chapter.current, {
        scope: preview.scope, requestId: 'commission-d2:' + active.delivery.receiptKey,
        command: { kind: 'minimum-supply', route: 'courier', expectedPublicRev },
      }, {
        save: chapter.current.save, actorId: member.actorId, authorized: true, compatibleMapVersions: [preview.scope.mapVersion],
        verified: { kind: 'minimum-supply', route: 'courier' },
      });
      if (decision.status !== 'committed' || decision.intents.length !== 1 ||
          decision.intents[0]?.kind !== 'public-transition' || decision.intents[0].transition !== 'minimum-supply' ||
          decision.state.players !== chapter.current.players || decision.receipt.rewardIntentKey !== null ||
          !decision.state.public.minimumSupply || decision.state.public.publicRev !== expectedPublicRev + 1) {
        return denied('D2_WATER_PREPARE_FAILED');
      }
      const receipt: CommissionReceipt = Object.freeze({ currentPublicRev: decision.state.public.publicRev, minimumSupply: true });
      const remembered = new Map(commissioned).set(handoff, { seat, expectedPublicRev, receipt });
      const result = { status: 'commissioned' as const, ...receipt };
      const observedImage = installsPersonalWater ? {
        ...image, publicRev: receipt.currentPublicRev, gauges: readCreekBayHydraulicGauges(image.field),
      } : null;

      // Everything that can reject, read storage, allocate, or call an
      // adapter is above. These are synchronous assignments to private
      // in-memory objects; no observer can run between them.
      world.grid = image.grid;
      world.fluid = image.field;
      chapter.current = decision.state;
      commissioned = remembered;
      publishedWater = observedImage;
      return result;
    },
  });

  const api = {
    ...preview,
    move(seat: R2CreekBayPreviewSeat, dx: number, dy: number) {
      const result = preview.move(seat, dx, dy);
      const active = trials.get(seat);
      const member = locate(seat);
      // A blocked move can still have slid away from the dry apron.
      if (active !== undefined && (member === null || !atDryControl(member.position, active.route))) trials.delete(seat);
      return result;
    },
    readValve(seat: R2CreekBayPreviewSeat, route: R2Ch01Route) {
      const member = locate(seat);
      if (member === null) return denied('FOREIGN_SEAT');
      if (!control(route)) return denied('INVALID_ROUTE');
      if (!atDryControl(member.position, route)) return denied('VALVE_OUT_OF_REACH');
      return { status: 'meter' as const, hydraulic: readCreekBayHydraulicGauges(world.fluid) };
    },
    beginValveTrial(seat: R2CreekBayPreviewSeat, route: R2Ch01Route) {
      const member = locate(seat);
      if (member === null) return denied('FOREIGN_SEAT');
      if (!control(route)) return denied('INVALID_ROUTE');
      if (!operators.has(member.actorId)) return denied('VALVE_OPERATOR_REQUIRED');
      const chosen = projectFixed(member.actorId);
      if (chosen.status !== 'accepted' || chosen.route !== route) return denied('VALVE_ROUTE_REQUIRED');
      if (!atDryControl(member.position, route)) return denied('VALVE_OUT_OF_REACH');
      if (trials.has(seat)) return denied('VALVE_TRIAL_ACTIVE');
      const startPublicRev = publicState().publicRev;
      if (commissionPolicy !== undefined && (!commissionPolicy.publishers.has(member.actorId) || route !== 'courier')) {
        return denied('D2_WATER_COMMISSIONER_REQUIRED');
      }
      const delivery = currentDelivery(seat, member.actorId, startPublicRev);
      if (commissionPolicy !== undefined && delivery === null) return denied('D2_WATER_DELIVERY_REQUIRED');
      const engine = createCreekBayHydraulicTrial({ ...preview.scope, mode: 'in-process-hydraulics', backend: 'memory', route }, world.fluid);
      if (engine === null || !engine.openSource()) return denied('VALVE_BASELINE_UNAVAILABLE');
      const handle: R2CreekBayValveTrial = Object.freeze({ [trialBrand]: true as const });
      const active: Active = { handle, route, engine, startPublicRev, delivery, handoff: null };
      trials.set(seat, active);
      return { status: 'started' as const, handle, hydraulic: engine.read() };
    },
    readValveTrial(seat: R2CreekBayPreviewSeat, handle: R2CreekBayValveTrial) {
      const owner = atTrial(seat, handle);
      return owner.status === 'denied' ? owner : trialView(owner.active);
    },
    stepValveTrial(seat: R2CreekBayPreviewSeat, handle: R2CreekBayValveTrial) {
      const owner = atTrial(seat, handle);
      if (owner.status === 'denied') return owner;
      const phase = owner.active.engine.phase();
      if (phase !== 'source-flow' && phase !== 'tail-flow') return denied('VALVE_TRIAL_PHASE');
      owner.active.engine.step();
      return trialView(owner.active);
    },
    openValveTail(seat: R2CreekBayPreviewSeat, handle: R2CreekBayValveTrial) {
      const owner = atTrial(seat, handle);
      if (owner.status === 'denied') return owner;
      if (owner.active.engine.phase() !== 'source-ready') return denied('VALVE_TRIAL_PHASE');
      owner.active.engine.openTail();
      return trialView(owner.active);
    },
    cancelValveTrial(seat: R2CreekBayPreviewSeat, handle: R2CreekBayValveTrial) {
      const owner = owned(seat, handle);
      if (owner.status === 'denied') return owner;
      trials.delete(seat);
      return { status: 'cancelled' as const };
    },
  };
  return {
    api, world, locate, projectFixed, publicState, commissioner, applyCourierPersonal, personalView,
    readObservedSupply(seat: R2CreekBayPreviewSeat) {
      const member = locate(seat), current = publicState(), image = publishedWater;
      if (member === null || image === null || !current.minimumSupply || current.supplyRoute !== 'courier' ||
          current.publicRev !== image.publicRev || world.grid !== image.grid || world.fluid !== image.field ||
          !atDryControl(member.position, 'courier')) return null;
      // Read both endpoints from the still-installed, independently
      // verified at-rest field. Baseline water, a private trial, or
      // a public flag cannot stand in for these actual samples.
      const now = readCreekBayHydraulicGauges(world.fluid), old = image.gauges;
      if (now.inlet !== old.inlet || now.split !== old.split ||
          now.homes !== old.homes || now.nursery !== old.nursery || now.nest !== old.nest) return null;
      return { publicRev: image.publicRev, gauges: { homes: now.homes, nursery: now.nursery } };
    },
  };
}

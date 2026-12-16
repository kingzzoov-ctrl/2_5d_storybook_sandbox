import { CREEK_BAY_GRAYBOX } from '../world/chapters/creek_bay_graybox.ts';
import {
  buildCreekBayPreviewTerrain, CREEK_BAY_PREVIEW_MAP_VERSION, CREEK_BAY_WORKSHOP_BOARD,
} from '../world/chapters/creek_bay_terrain.ts';
import { resolveR2NpcContact, type R2NpcContactSnapshot, type R2NpcContactTarget } from '../npc/r2_role_contact.ts';
import { createR2Ch01State, r2Ch01PersonalOf, type R2Ch01Route } from '../quests/r2_ch01_progress.ts';
import { createR2FixedState, decideR2FixedQuest, R2_FIXED_CREEK_BAY_ID } from '../quests/r2_fixed_quest.ts';
import { WorldSim } from './world_sim.ts';

/**
 * Explicitly in-process only. Does not construct RoomRuntime or install any
 * transport/registry, because even legacy join() grants its starting pack.
 * Reuses the engine's tile and movement APIs, not the legacy assembly or a
 * graph masquerading as collision. No game clock or adapter for physical
 * progress. Only a private, in-memory bulletin opt-in is writable.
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
  if (!validKey(options.worldSaveId) || !validKey(options.saveEpoch)) throw new Error('Missing preview save identity');
  if (!Array.isArray(options.authorizedActors) || options.authorizedActors.length < 1 ||
      options.authorizedActors.length > CAPACITY ||
      [...options.authorizedActors].some(id => !validKey(id)) ||
      new Set(options.authorizedActors).size !== options.authorizedActors.length) {
    throw new Error('Preview requires one or two distinct, pre-authorized actors');
  }
}
type PreviewDenial = 'FOREIGN_SEAT' | 'INVALID_PROBE' | 'INVALID_ROUTE'
  | 'FIXED_BOARD_UNAVAILABLE' | 'FIXED_BOARD_OUT_OF_REACH' | 'FIXED_ACCEPT_REJECTED';
const denied = <R extends PreviewDenial>(reason: R) => ({ status: 'denied' as const, reason });

export function createR2CreekBayPreview(options: R2CreekBayPreviewOptions) {
  // Reject bad scope and options before constructing any engine objects.
  checkOptions(options);
  const terrain = buildCreekBayPreviewTerrain();
  const scope = Object.freeze({
    contentKey: options.contentKey,
    mapVersion: options.mapVersion,
    worldSaveId: options.worldSaveId,
    saveEpoch: options.saveEpoch,
  });
  // Structured, R2-domain identity; never room_main, play, or a pathname.
  const roomId = JSON.stringify(['r2-in-process-preview', scope.contentKey, scope.worldSaveId, scope.saveEpoch]);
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
      world.setCell(x, y, terrain.cells[y * terrain.engineSize + x]!);
    }
  }
  const chapter = createR2Ch01State(scope);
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

  return {
    scope,
    roomId,
    /** Issuance for the trusted in-process installer, never a client view. */
    seats,
    view(seat: R2CreekBayPreviewSeat) {
      const member = locate(seat);
      if (member === null) return denied('FOREIGN_SEAT');
      const personal = r2Ch01PersonalOf(chapter, member.actorId);
      return {
        status: 'view' as const,
        actorId: member.actorId,
        position: member.position,
        public: { ...chapter.public },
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
        actorId, authorized: true, compatibleMaps: [scope.mapVersion], chapter,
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
}

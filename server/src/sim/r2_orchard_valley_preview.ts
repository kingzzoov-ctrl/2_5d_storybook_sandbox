import { ITEM_BY_ID, matchRecipeByTags } from '../../../shared/constants/items.ts';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { buildOrchardValleyScene, ORCHARD_CHAPTER, ORCHARD_CONTENT, ORCHARD_FIRST_MILL_EVIDENCE,
  ORCHARD_MAP, ORCHARD_NODES, ORCHARD_SITES } from '../world/chapters/orchard_valley_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

export interface OrchardValleyPreviewOptions {
  readonly mode: 'in-process-orchard-valley';
  readonly backend: 'memory';
  readonly contentKey: typeof ORCHARD_CONTENT;
  readonly mapVersion: typeof ORCHARD_MAP;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}
const seatTag = Symbol('orchard-seat'), batchTag = Symbol('orchard-batch'), evidenceTag = Symbol('orchard-evidence');
export interface OrchardSeat { readonly [seatTag]: true }
export interface OrchardBatch { readonly [batchTag]: true }
export interface OrchardEvidence { readonly [evidenceTag]: true }
type Mill = 'west' | 'east';
type Stage = 'sealed' | 'loaded' | 'milled' | 'weighed' | 'received';
type Site = keyof typeof ORCHARD_SITES;
const KEYS = ['mode', 'backend', 'contentKey', 'mapVersion', 'worldSaveId', 'saveEpoch', 'authorizedActors'];
const validId = (x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(x);
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const WHEAT = 123, FLOUR = 163, MILL = 509;
const STATIONS = {
  west: { machine: 'westMill', scale: 'westScale' },
  east: { machine: 'eastMill', scale: 'eastScale' },
} as const;

interface Batch {
  readonly hold: OrchardBatch;
  readonly mill: Mill;
  stage: Stage;
  grain: number;
  flour: number;
}
interface SeatState {
  readonly actor: string;
  drySeen: boolean;
  wetSeen: boolean;
  batch: Batch | null;
  evidence: OrchardEvidence | null;
}

/** Uses the real recipe once; counter entries are captive test custody, not player stock or proof of powered machinery. */
export function createOrchardValleyPreview(options: OrchardValleyPreviewOptions) {
  const built = makeOrchardPreview(options, null);
  return Object.freeze({ ...built, receiveAtFerry(seat: OrchardSeat, hold: OrchardBatch) {
    const result = built.receiveAtFerry(seat, hold);
    if (result.status === 'transfer-lot-deposited') throw new Error('Unexpected standalone transfer');
    return result;
  } });
}

/** Internal composition port. The paired factory, not a seat caller, owns the ledger. */
export function createOrchardTransferSource(options: OrchardValleyPreviewOptions,
  transfer: { canMill(actor: string): boolean; depositOne(actor: string): number | null }) {
  return makeOrchardPreview(options, transfer);
}

function makeOrchardPreview(options: OrchardValleyPreviewOptions,
  transfer: { canMill(actor: string): boolean; depositOne(actor: string): number | null } | null) {
  if (!options || typeof options !== 'object' || Object.keys(options).length !== KEYS.length ||
      !KEYS.every(k => Object.hasOwn(options, k)) || options.mode !== 'in-process-orchard-valley' ||
      options.backend !== 'memory' || options.contentKey !== ORCHARD_CONTENT || options.mapVersion !== ORCHARD_MAP ||
      !validId(options.worldSaveId) || !validId(options.saveEpoch) || !Array.isArray(options.authorizedActors) ||
      options.authorizedActors.length < 1 || options.authorizedActors.length > 4 ||
      !Array.from(options.authorizedActors).every(validId) ||
      new Set(options.authorizedActors).size !== options.authorizedActors.length) throw new Error('Explicit isolated Orchard scope required');
  const recipe = ITEM_BY_ID.get(FLOUR);
  const grainPerLot = recipe?.recipe?.[WHEAT];
  const output = recipe?.output ?? 1;
  if (recipe?.station !== MILL || grainPerLot === undefined || !Number.isSafeInteger(grainPerLot) ||
      grainPerLot <= 0 || !Number.isSafeInteger(output) || output <= 0) throw new Error('Missing reviewed single-input mill recipe');
  if (transfer && (grainPerLot !== 2 || output !== 1)) throw new Error('Orchard transfer requires exact reviewed mill yield');
  const { contentKey, mapVersion, worldSaveId, saveEpoch } = options;
  const scope = Object.freeze({ contentKey, mapVersion, worldSaveId, saveEpoch, chapter: ORCHARD_CHAPTER });
  const scene = buildOrchardValleyScene();
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < scene.width && y < scene.height;
  const world = new WorldSim({
    sizeCells: scene.engineSize, roomId: JSON.stringify([options.mode, contentKey, mapVersion, worldSaveId, saveEpoch]),
    seed: 743, collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x, y) => inside(x, y) ? ORCHARD_CHAPTER : null,
    biomeAt: (x, y) => inside(x, y) ? 'VALLEY' : null,
  });
  for (let y = 0; y < scene.engineSize; y++) {
    for (let x = 0; x < scene.engineSize; x++) world.setCell(x, y, scene.tiles[y * scene.engineSize + x]!);
  }
  const members = new Map<OrchardSeat, SeatState>();
  const seats = Object.freeze(Array.from(options.authorizedActors, (actor, i) => {
    const seat: OrchardSeat = Object.freeze({ [seatTag]: true as const });
    world.addPlayer(actor, scene.entry[0] + 0.5 + (i % 2) * 0.25, scene.entry[1] + 0.5 + Math.floor(i / 2) * 0.25);
    members.set(seat, { actor, drySeen: false, wetSeen: false, batch: null, evidence: null });
    return Object.freeze({ actor, seat });
  }));
  function near(m: SeatState, site: Site) {
    const p = world.playerPosition(m.actor);
    if (!p || p.z !== 0) return false;
    const here = [Math.floor(p.x), Math.floor(p.y)] as const;
    const { anchor, at: [x, y], obj } = ORCHARD_SITES[site];
    const [ax, ay] = ORCHARD_NODES[anchor];
    if (!inside(...here) || Math.abs(here[0] - ax) > 2 || Math.abs(here[1] - ay) > 2) return false;
    const tile = world.grid.fieldsAt(...here);
    return tile.elev === Elevation.GROUND && tile.base === BaseFluid.GRASS && tile.floor === 2 && tile.obj === 0 &&
      world.blockAt(x, y) === obj && Math.hypot(p.x - x - 0.5, p.y - y - 0.5) <= 2.3 &&
      // Skip only the verified target so a solid fixture cannot bypass intervening blockers.
      !losBlocked(p.x, p.y, x + 0.5, y + 0.5,
        (a, b) => !inside(a, b) || ((a !== x || b !== y) && isSolidObj(world.blockAt(a, b))));
  }
  const owned = (m: SeatState, hold: OrchardBatch) => m.batch?.hold === hold ? m.batch : null;
  const tally = (b: Batch) => ({ stage: b.stage, mill: b.mill, grain: b.grain, flour: b.flour });
  return Object.freeze({
    scope, seats,
    view(seat: OrchardSeat) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      return { status: 'view' as const, position: world.playerPosition(m.actor), postedDesk: 'public-notice' as const,
        drySeen: m.drySeen, wetSeen: m.wetSeen, batch: m.batch ? tally(m.batch) : null, evidenceSigned: m.evidence !== null };
    },
    move(seat: OrchardSeat, dx: number, dy: number) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > 0.5) return deny('invalid-probe');
      const p = world.playerPosition(m.actor)!;
      const moved = world.applyPlayerMove(m.actor, p.x + dx, p.y + dy);
      return { status: moved ? 'moved' as const : 'blocked' as const, position: world.playerPosition(m.actor) };
    },
    observeTerrace(seat: OrchardSeat, observation: 'dry-deck' | 'closed-low-terrace') {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (observation !== 'dry-deck' && observation !== 'closed-low-terrace') return deny('invalid-observation');
      const dry = observation === 'dry-deck';
      if (!near(m, dry ? 'drySign' : 'wetSign')) return deny('out-of-reach');
      // The closed-low observation is a real collision terrain fact, not a simulated weather event.
      if (!dry && world.grid.fieldsAt(22, 18).elev !== Elevation.DEEP) return deny('unavailable-terrace');
      if (dry) m.drySeen = true; else m.wetSeen = true;
      return { status: 'observed' as const, observation };
    },
    takeFarmTrial(seat: OrchardSeat, mill: Mill) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (mill !== 'west' && mill !== 'east') return deny('invalid-mill');
      if (!m.drySeen || !m.wetSeen || m.evidence || (transfer && !transfer.canMill(m.actor))) return deny('wrong-stage');
      if (!near(m, 'farmLedger')) return deny('out-of-reach');
      if (m.batch && (m.batch.mill !== mill || m.batch.stage !== 'sealed')) return deny('wrong-stage');
      m.batch ??= { hold: Object.freeze({ [batchTag]: true as const }), stage: 'sealed', mill, grain: grainPerLot, flour: 0 };
      return { status: 'checked-out' as const, hold: m.batch.hold, trial: tally(m.batch) };
    },
    returnSealedTrial(seat: OrchardSeat, hold: OrchardBatch) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const b = owned(m, hold);
      if (!b) return deny('stale-batch');
      if (b.stage !== 'sealed') return deny('wrong-stage');
      if (!near(m, 'farmLedger')) return deny('out-of-reach');
      m.batch = null;
      return { status: 'returned-sealed' as const };
    },
    workMill(seat: OrchardSeat, hold: OrchardBatch, mill: Mill, action: 'load' | 'turn' | 'weigh') {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const b = owned(m, hold);
      if (!b) return deny('stale-batch');
      if (mill !== b.mill) return deny('wrong-mill');
      if (action !== 'load' && action !== 'turn' && action !== 'weigh') return deny('invalid-action');
      const station = STATIONS[b.mill];
      if (!near(m, action === 'weigh' ? station.scale : station.machine)) return deny('out-of-reach');
      if (action === 'load' && b.stage === 'sealed') b.stage = 'loaded';
      else if (action === 'turn' && b.stage === 'loaded') {
        const match = matchRecipeByTags(FLOUR, { [WHEAT]: b.grain });
        if (!match.ok || Object.keys(match.consumed).length !== 1 || match.consumed[WHEAT] !== b.grain || b.flour !== 0) {
          return deny('recipe-cannot-settle');
        }
        // Local one-batch transition only: no grant, standard action dispatch, or world mutation.
        b.grain -= match.consumed[WHEAT];
        b.flour = output;
        b.stage = 'milled';
      } else if (action === 'weigh' && b.stage === 'milled' && b.grain === 0 && b.flour === output) b.stage = 'weighed';
      else return deny('wrong-stage');
      return { status: 'trial-operation' as const, trial: tally(b) };
    },
    receiveAtFerry(seat: OrchardSeat, hold: OrchardBatch) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const b = owned(m, hold);
      if (!b) return deny('stale-batch');
      if (b.stage !== 'weighed' && b.stage !== 'received') return deny('wrong-stage');
      if (!near(m, 'ferryLedger')) return deny('out-of-reach');
      if (transfer) {
        if (b.stage !== 'weighed' || b.grain !== 0 || b.flour !== 1) return deny('wrong-stage');
        const deposited = transfer.depositOne(m.actor);
        if (deposited === null) return deny('wrong-stage');
        m.batch = null; // debit the physical source batch on the same synchronous turn
        return { status: 'transfer-lot-deposited' as const, deposited };
      }
      b.stage = 'received';
      m.evidence ??= Object.freeze({ [evidenceTag]: true as const });
      return { status: 'private-trial-evidence' as const, key: ORCHARD_FIRST_MILL_EVIDENCE, evidence: m.evidence, trial: tally(b) };
    },
    readEvidence(seat: OrchardSeat, evidence: OrchardEvidence) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      return m.evidence !== null && m.evidence === evidence
        ? { status: 'private-trial-evidence' as const, key: ORCHARD_FIRST_MILL_EVIDENCE, evidence: m.evidence }
        : deny('stale-evidence');
    },
  });
}

import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { buildDawnTownScene, DAWN_TOWN_CHAPTER, DAWN_TOWN_CONTENT, DAWN_TOWN_NODES, DAWN_TOWN_SITES, DAWN_TOWN_VERSION } from '../world/chapters/dawn_town_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

/** Captive preview: not a network, identity, inventory, or public route authority. */
export interface DawnTownPreviewOptions {
  readonly mode: 'in-process-dawn-town';
  readonly backend: 'memory';
  readonly contentKey: typeof DAWN_TOWN_CONTENT;
  readonly mapVersion: typeof DAWN_TOWN_VERSION;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}
const seatBrand = Symbol('dawn-town-seat');
const jobBrand = Symbol('dawn-town-shift');
const bookmarkBrand = Symbol('dawn-town-bookmark');
export interface DawnTownSeat { readonly [seatBrand]: true }
export interface DawnTownShift { readonly [jobBrand]: true }
export interface DawnTownBookmark { readonly [bookmarkBrand]: true }
type Route = 'workshop' | 'postal';
type Site = keyof typeof DAWN_TOWN_SITES;
type Denial = 'foreign-seat' | 'out-of-reach' | 'invalid-probe' | 'wrong-stage' | 'wrong-route' | 'stale-shift';
const deny = (reason: Denial) => ({ status: 'denied' as const, reason });
const KEYS = ['mode', 'backend', 'contentKey', 'mapVersion', 'worldSaveId', 'saveEpoch', 'authorizedActors'];
const id = (x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(x);
type Member = {
  readonly actor: string; sawBucket: boolean; route: Route | null; active: DawnTownShift | null;
  jig: 'released' | 'stop-set' | 'pressed'; firstShift: Route | null; visitedLamp: boolean; bookmark: DawnTownBookmark | null;
};

export function createDawnTownPreview(options: DawnTownPreviewOptions) {
  if (!options || typeof options !== 'object' || !KEYS.every(k => Object.hasOwn(options, k)) ||
      Object.keys(options).length !== KEYS.length || options.mode !== 'in-process-dawn-town' ||
      options.backend !== 'memory' || options.contentKey !== DAWN_TOWN_CONTENT ||
      options.mapVersion !== DAWN_TOWN_VERSION || !id(options.worldSaveId) || !id(options.saveEpoch) ||
      !Array.isArray(options.authorizedActors) || options.authorizedActors.length < 1 ||
      options.authorizedActors.length > 4 || !Array.from(options.authorizedActors).every(id) ||
      new Set(options.authorizedActors).size !== options.authorizedActors.length) {
    throw new Error('Explicit isolated Dawn Town scope and members required');
  }
  const { mode, contentKey, mapVersion, worldSaveId, saveEpoch } = options;
  const scope = Object.freeze({ contentKey, mapVersion, worldSaveId, saveEpoch, chapter: DAWN_TOWN_CHAPTER });
  const scene = buildDawnTownScene();
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < scene.width && y < scene.height;
  const world = new WorldSim({
    sizeCells: scene.engineSize, roomId: JSON.stringify([mode, contentKey, mapVersion, worldSaveId, saveEpoch]),
    seed: 740, collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x, y) => inside(x, y) ? DAWN_TOWN_CHAPTER : null,
    biomeAt: (x, y) => inside(x, y) ? 'MEADOW' : null,
  });
  for (let y = 0; y < scene.engineSize; y++) {
    for (let x = 0; x < scene.engineSize; x++) world.setCell(x, y, scene.tiles[y * scene.engineSize + x]!);
  }
  const people = new Map<DawnTownSeat, Member>();
  const seats = Object.freeze(Array.from(options.authorizedActors, (actor, i) => {
    const seat: DawnTownSeat = Object.freeze({ [seatBrand]: true as const });
    world.addPlayer(actor, scene.entry[0] + 0.5 + (i % 2) * 0.25, scene.entry[1] + 0.5 + Math.floor(i / 2) * 0.25);
    people.set(seat, { actor, sawBucket: false, route: null, active: null, jig: 'released', firstShift: null, visitedLamp: false, bookmark: null });
    return Object.freeze({ actor, seat });
  }));
  function reachable(m: Member, site: Site): boolean {
    const position = world.playerPosition(m.actor);
    if (!position || position.z !== 0) return false;
    const here = [Math.floor(position.x), Math.floor(position.y)] as const;
    const { anchor, at: [tx, ty], obj } = DAWN_TOWN_SITES[site];
    const [ax, ay] = DAWN_TOWN_NODES[anchor];
    if (!inside(...here) || Math.abs(here[0] - ax) > 2 || Math.abs(here[1] - ay) > 2) return false;
    const tile = world.grid.fieldsAt(...here);
    return tile.elev === Elevation.GROUND && tile.base === BaseFluid.GRASS && tile.floor === 2 && tile.obj === 0 &&
      world.blockAt(tx, ty) === obj && world.fluid.amountAt(...here) === 0 && world.fluid.amountAt(tx, ty) === 0 &&
      Math.hypot(position.x - tx - 0.5, position.y - ty - 0.5) <= 2.35 &&
      // Skip only the verified target so a solid fixture cannot bypass intervening blockers.
      !losBlocked(position.x, position.y, tx + 0.5, ty + 0.5,
        (x, y) => !inside(x, y) || ((x !== tx || y !== ty) && isSolidObj(world.blockAt(x, y))));
  }
  function view(seat: DawnTownSeat) {
    const m = people.get(seat);
    if (!m) return deny('foreign-seat');
    return {
      status: 'view' as const, scope, position: world.playerPosition(m.actor),
      publicDesk: 'posted-notice' as const, // No person, employer rights, or author voice inferred.
      sawBucket: m.sawBucket, route: m.route, firstShift: m.firstShift, visitedLamp: m.visitedLamp,
      bookmarkSigned: m.bookmark !== null,
    };
  }
  return Object.freeze({
    scope, seats, view,
    move(seat: DawnTownSeat, dx: number, dy: number) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > 0.5) return deny('invalid-probe');
      const p = world.playerPosition(m.actor)!;
      const moved = world.applyPlayerMove(m.actor, p.x + dx, p.y + dy);
      return { status: moved ? 'moved' as const : 'blocked' as const, position: world.playerPosition(m.actor) };
    },
    readEmptyFountain(seat: DawnTownSeat) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (!reachable(m, 'bucket')) return deny('out-of-reach');
      m.sawBucket = true;
      return { status: 'observed-empty-fountain' as const };
    },
    chooseFirstShift(seat: DawnTownSeat, route: Route) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (route !== 'workshop' && route !== 'postal') return deny('wrong-route');
      if (!m.sawBucket || m.active || m.firstShift) return deny('wrong-stage');
      if (!reachable(m, 'briefing')) return deny('out-of-reach');
      m.route = route;
      return { status: 'chosen' as const, route };
    },
    takeShift(seat: DawnTownSeat) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (!m.route || m.firstShift) return deny('wrong-stage');
      if (!reachable(m, m.route === 'workshop' ? 'bench' : 'dispatch')) return deny('out-of-reach');
      // Physical fixture + one personal checkout, separate from player inventory.
      m.active ??= Object.freeze({ [jobBrand]: true as const });
      return { status: 'checked-out' as const, route: m.route, shift: m.active };
    },
    operateWorkshopLever(seat: DawnTownSeat, shift: DawnTownShift, action: 'set-stop' | 'press') {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (action !== 'set-stop' && action !== 'press') return deny('invalid-probe');
      if (m.route !== 'workshop') return deny('wrong-route');
      if (m.active !== shift || !m.active) return deny('stale-shift');
      if (!reachable(m, 'bench')) return deny('out-of-reach');
      if (action === 'set-stop' && m.jig === 'released') m.jig = 'stop-set';
      else if (action === 'press' && m.jig === 'stop-set') m.jig = 'pressed';
      else return deny('wrong-stage');
      return { status: 'practice-jig' as const, position: m.jig };
    },
    finishShift(seat: DawnTownSeat, shift: DawnTownShift) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (!m.route || !m.active || m.active !== shift || m.firstShift) return deny('stale-shift');
      if (!reachable(m, m.route === 'workshop' ? 'bench' : 'relay')) return deny('out-of-reach');
      if (m.route === 'workshop' && m.jig !== 'pressed') return deny('wrong-stage');
      // Signed successful practice or real local desk handoff, not CRAFT.
      m.firstShift = m.route;
      m.active = null;
      return { status: 'first-shift-complete' as const, route: m.firstShift };
    },
    returnUncheckedShift(seat: DawnTownSeat, shift: DawnTownShift) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (!m.route || !m.active || m.active !== shift) return deny('stale-shift');
      if (!reachable(m, m.route === 'workshop' ? 'bench' : 'dispatch')) return deny('out-of-reach');
      m.active = null;
      m.route = null;
      m.jig = 'released';
      return { status: 'returned-unconsumed' as const };
    },
    verifyReturnLamp(seat: DawnTownSeat) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (!m.firstShift) return deny('wrong-stage');
      if (!reachable(m, 'lamp')) return deny('out-of-reach');
      m.visitedLamp = true;
      return { status: 'observed-return-lamp' as const };
    },
    signPersonalBookmark(seat: DawnTownSeat) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (!m.firstShift || !m.visitedLamp) return deny('wrong-stage');
      if (!reachable(m, 'returnBoard')) return deny('out-of-reach');
      m.bookmark ??= Object.freeze({ [bookmarkBrand]: true as const });
      return { status: 'personal-bookmark' as const, bookmark: m.bookmark };
    },
    readPersonalBookmark(seat: DawnTownSeat, bookmark: DawnTownBookmark) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      return m.bookmark === bookmark && m.bookmark !== null
        ? { status: 'personal-bookmark' as const, bookmark: m.bookmark } : deny('wrong-stage');
    },
  });
}

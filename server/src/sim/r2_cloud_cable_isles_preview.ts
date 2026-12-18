import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { buildCloudCableIslesScene, CLOUD_DOCK_CHAPTER, CLOUD_DOCK_CONTENT, CLOUD_DOCK_EVIDENCE,
  CLOUD_DOCK_MAP, CLOUD_DOCK_MARKS, CLOUD_DOCK_NODES, CLOUD_DOCK_SITES } from '../world/chapters/cloud_cable_isles_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

type Dock = 'windDock' | 'leeDock';
type Entry = 'windEntry' | 'leeEntry';
type Shape = typeof CLOUD_DOCK_MARKS[Dock]['shape'];
type Site = keyof typeof CLOUD_DOCK_SITES;
export interface CloudCableIslesPreviewOptions {
  readonly mode: 'in-process-cloud-cable-isles';
  readonly backend: 'memory';
  readonly entry: Entry;
  readonly contentKey: typeof CLOUD_DOCK_CONTENT;
  readonly mapVersion: typeof CLOUD_DOCK_MAP;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}
const seatTag = Symbol('cloud-dock-seat'), kitTag = Symbol('cloud-dock-check'), resultTag = Symbol('cloud-dock-rehearsal');
export interface CloudDockSeat { readonly [seatTag]: true }
export interface CloudDockKit { readonly [kitTag]: true }
export interface CloudDockReceipt { readonly [resultTag]: true }
const optionKeys = ['mode', 'backend', 'entry', 'contentKey', 'mapVersion', 'worldSaveId', 'saveEpoch', 'authorizedActors'];
const validId = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(s);
const isDock = (s: unknown): s is Dock => s === 'windDock' || s === 'leeDock';
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const marks: readonly Dock[] = ['windDock', 'leeDock'];
interface Trial {
  readonly kit: CloudDockKit;
  readonly observed: Set<Dock>;
  readonly checked: Set<Dock>;
  returnMarkerChecked: boolean;
  returnedAfterSign: boolean;
}
interface Member {
  readonly actor: string;
  trial: Trial | null;
  receipt: CloudDockReceipt | null;
}

/** Not a safe arrival oracle, freight delivery, weather observation or launch authority. */
export function createCloudCableIslesPreview(o: CloudCableIslesPreviewOptions) {
  const { verifyCheckedDock: _practiceCompositionPort, returnSignedKit: _signedReturnPort, ...standalone } = createCloudDockPractice(o);
  return Object.freeze(standalone);
}

/** Private rehearsal composition verifies a checked physical end and returns
 * a signed empty kit. Neither port mints a docket or authorizes travel. */
export function createCloudDockPractice(o: CloudCableIslesPreviewOptions) {
  if (!o || typeof o !== 'object' || Object.keys(o).length !== optionKeys.length ||
      !optionKeys.every(k => Object.hasOwn(o, k)) || o.mode !== 'in-process-cloud-cable-isles' || o.backend !== 'memory' ||
      (o.entry !== 'windEntry' && o.entry !== 'leeEntry') || o.contentKey !== CLOUD_DOCK_CONTENT || o.mapVersion !== CLOUD_DOCK_MAP ||
      !validId(o.worldSaveId) || !validId(o.saveEpoch) || !Array.isArray(o.authorizedActors) ||
      o.authorizedActors.length < 1 || o.authorizedActors.length > 4 || !Array.from(o.authorizedActors).every(validId) ||
      new Set(o.authorizedActors).size !== o.authorizedActors.length) throw new Error('Explicit isolated Cloud Cable scope required');
  const { contentKey, mapVersion, worldSaveId, saveEpoch, entry } = o;
  const scope = Object.freeze({ contentKey, mapVersion, worldSaveId, saveEpoch, entry, chapter: CLOUD_DOCK_CHAPTER });
  const home: Dock = entry === 'windEntry' ? 'windDock' : 'leeDock';
  const layout = buildCloudCableIslesScene();
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < layout.width && y < layout.height;
  const world = new WorldSim({
    sizeCells: layout.engineSize, roomId: JSON.stringify([o.mode, contentKey, mapVersion, worldSaveId, saveEpoch]),
    seed: 753, collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x, y) => inside(x, y) ? CLOUD_DOCK_CHAPTER : null,
    biomeAt: (x, y) => inside(x, y) ? 'SKYSEA' : null,
  });
  for (let y = 0; y < layout.engineSize; y++) {
    for (let x = 0; x < layout.engineSize; x++) world.setCell(x, y, layout.tiles[y * layout.engineSize + x]!);
  }
  const members = new Map<CloudDockSeat, Member>();
  const [sx, sy] = CLOUD_DOCK_NODES[entry];
  const seats = Object.freeze(Array.from(o.authorizedActors, (actor, i) => {
    const seat: CloudDockSeat = Object.freeze({ [seatTag]: true as const });
    world.addPlayer(actor, sx + 0.5 + (i % 2) * 0.25, sy + 0.5 + Math.floor(i / 2) * 0.25);
    members.set(seat, { actor, trial: null, receipt: null });
    return Object.freeze({ actor, seat });
  }));
  function near(m: Member, site: Site) {
    const p = world.playerPosition(m.actor);
    if (!p || p.z !== 0 || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
    const hx = Math.floor(p.x), hy = Math.floor(p.y);
    const { at: [x, y], anchor, obj } = CLOUD_DOCK_SITES[site];
    const [ax, ay] = CLOUD_DOCK_NODES[anchor];
    if (!inside(hx, hy) || !inside(x, y) || Math.abs(hx - ax) > 2 || Math.abs(hy - ay) > 2) return false;
    const t = world.grid.fieldsAt(hx, hy);
    if (t.elev !== Elevation.GROUND || t.base !== BaseFluid.GRASS || t.floor !== 2 || t.obj !== 0 ||
        world.blockAt(x, y) !== obj || Math.hypot(p.x - x - 0.5, p.y - y - 0.5) > 2.35) return false;
    // Shared LOS treats a solid endpoint as immediately clear. Exempt only
    // this already authenticated fixture, preserving intervening blockers.
    return !losBlocked(p.x, p.y, x + 0.5, y + 0.5, (a, b) =>
      !inside(a, b) || ((a !== x || b !== y) && isSolidObj(world.blockAt(a, b))));
  }
  const trialFor = (m: Member, kit: CloudDockKit) => m.trial?.kit === kit ? m.trial : null;
  const lookup = (m: Member, kit: CloudDockKit) => {
    const t = trialFor(m, kit);
    return t && !t.returnedAfterSign ? t : null;
  };
  return Object.freeze({
    scope, seats,
    view(seat: CloudDockSeat) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      return {
        status: 'view' as const, position: world.playerPosition(m.actor), home, desk: 'posted-notice' as const,
        checked: marks.filter(k => m.trial?.checked.has(k)), returnMarkerChecked: m.trial?.returnMarkerChecked ?? false,
        receiptSigned: m.receipt !== null,
      };
    },
    move(seat: CloudDockSeat, dx: number, dy: number) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > 0.5) return deny('invalid-probe');
      const p = world.playerPosition(m.actor)!;
      const moved = world.applyPlayerMove(m.actor, p.x + dx, p.y + dy);
      return { status: moved ? 'moved' as const : 'blocked' as const, position: world.playerPosition(m.actor) };
    },
    checkout(seat: CloudDockSeat) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (m.receipt) return deny('already-signed');
      if (!near(m, home)) return deny('out-of-reach');
      m.trial ??= { kit: Object.freeze({ [kitTag]: true as const }), observed: new Set(), checked: new Set(),
        returnMarkerChecked: false, returnedAfterSign: false };
      return { status: 'empty-practice-checkout' as const, kit: m.trial.kit };
    },
    observeDock(seat: CloudDockSeat, kit: CloudDockKit, dock: Dock) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!isDock(dock)) return deny('invalid-dock');
      const t = lookup(m, kit);
      if (!t || m.receipt) return deny('stale-kit');
      if (!near(m, dock)) return deny('out-of-reach');
      t.observed.add(dock);
      return { status: 'observed-posted-indicator' as const, dock, mark: { ...CLOUD_DOCK_MARKS[dock] } };
    },
    checkDock(seat: CloudDockSeat, kit: CloudDockKit, dock: Dock, shape: Shape) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!isDock(dock)) return deny('invalid-dock');
      const t = lookup(m, kit);
      if (!t || m.receipt) return deny('stale-kit');
      if (!near(m, dock)) return deny('out-of-reach');
      if (!t.observed.has(dock)) return deny('not-observed');
      if (shape !== CLOUD_DOCK_MARKS[dock].shape) return deny('wrong-indicator');
      t.checked.add(dock);
      return { status: 'local-empty-check' as const, dock };
    },
    verifyCheckedDock(seat: CloudDockSeat, kit: CloudDockKit, dock: Dock) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!isDock(dock)) return deny('invalid-dock');
      const t = lookup(m, kit);
      if (!t || m.receipt) return deny('stale-kit');
      if (!near(m, dock)) return deny('out-of-reach');
      return t.checked.has(dock) ? { status: 'verified-checked-dock' as const } : deny('not-checked');
    },
    checkShelteredReturn(seat: CloudDockSeat, kit: CloudDockKit) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const t = lookup(m, kit);
      if (!t || m.receipt) return deny('stale-kit');
      if (t.checked.size !== 2) return deny('incomplete-practice');
      if (!near(m, 'returnBay')) return deny('out-of-reach');
      t.returnMarkerChecked = true;
      return { status: 'sheltered-marker-checked' as const };
    },
    returnKit(seat: CloudDockSeat, kit: CloudDockKit) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!lookup(m, kit) || m.receipt) return deny('stale-kit');
      if (!near(m, home)) return deny('out-of-reach');
      m.trial = null;
      return { status: 'kit-returned' as const };
    },
    returnSignedKit(seat: CloudDockSeat, kit: CloudDockKit) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const t = lookup(m, kit);
      if (!t || !m.receipt) return deny('stale-kit');
      if (!near(m, home)) return deny('out-of-reach');
      t.returnedAfterSign = true;
      return { status: 'signed-kit-returned' as const };
    },
    signRehearsal(seat: CloudDockSeat, kit: CloudDockKit) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      // After return, the original kit can only identify an already signed
      // result at the same desk. It cannot mint a result or act as a live kit.
      const t = m.receipt ? trialFor(m, kit) : lookup(m, kit);
      if (!t) return deny('stale-kit');
      if (t.checked.size !== 2 || !t.returnMarkerChecked) return deny('incomplete-practice');
      if (!near(m, home)) return deny('out-of-reach');
      m.receipt ??= Object.freeze({ [resultTag]: true as const });
      return { status: 'private-two-dock-rehearsal' as const, key: CLOUD_DOCK_EVIDENCE, receipt: m.receipt };
    },
    readRehearsal(seat: CloudDockSeat, receipt: CloudDockReceipt) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      return m.receipt !== null && m.receipt === receipt
        ? { status: 'private-two-dock-rehearsal' as const, key: CLOUD_DOCK_EVIDENCE, receipt: m.receipt } : deny('stale-receipt');
    },
  });
}

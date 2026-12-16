import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { buildSaltTideStraitScene, SALT_TIDE_CHAPTER, SALT_TIDE_CONTENT, SALT_TIDE_EVIDENCE,
  SALT_TIDE_MAP, SALT_TIDE_NODES, SALT_TIDE_SITES } from '../world/chapters/salt_tide_strait_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

type Entry = 'riverBank' | 'cliffPath';
type Tower = 'headland' | 'island';
type Motif = 'ring-out' | 'triangle-back';
type Site = keyof typeof SALT_TIDE_SITES;
export interface SaltTidePreviewOptions {
  readonly mode: 'in-process-salt-tide-strait';
  readonly backend: 'memory';
  readonly entry: Entry;
  readonly contentKey: typeof SALT_TIDE_CONTENT;
  readonly mapVersion: typeof SALT_TIDE_MAP;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}
const seatId = Symbol('salt-tide-seat'), trialId = Symbol('salt-tide-trial'), receiptId = Symbol('salt-tide-rehearsal');
export interface SaltTideSeat { readonly [seatId]: true }
export interface SaltTideTrial { readonly [trialId]: true }
export interface SaltTideReceipt { readonly [receiptId]: true }
const expected = Object.freeze({
  headland: Object.freeze({ shape: 'ring-out', label: '◎ 陆岬发出' } as const),
  island: Object.freeze({ shape: 'triangle-back', label: '△ 白塔应答' } as const),
});
const optionKeys = ['mode', 'backend', 'entry', 'contentKey', 'mapVersion', 'worldSaveId', 'saveEpoch', 'authorizedActors'];
const validId = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(s);
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
type Phase = 'checked-out' | 'outbound' | 'received-island' | 'reply-staged' | 'received-headland';
interface Trial {
  readonly hold: SaltTideTrial;
  readonly read: Set<Tower>;
  phase: Phase;
}
interface Member {
  readonly actor: string;
  gaugeSeen: boolean;
  bankSeen: boolean;
  trial: Trial | null;
  receipt: SaltTideReceipt | null;
}

/** A private local round-trip rehearsal. Its signals are captive test states,
 * not real radio/light propagation, historical archive facts, grants or permits. */
export function createSaltTideStraitPreview(o: SaltTidePreviewOptions) {
  if (!o || typeof o !== 'object' || Object.keys(o).length !== optionKeys.length ||
      !optionKeys.every(k => Object.hasOwn(o, k)) || o.mode !== 'in-process-salt-tide-strait' || o.backend !== 'memory' ||
      (o.entry !== 'riverBank' && o.entry !== 'cliffPath') || o.contentKey !== SALT_TIDE_CONTENT || o.mapVersion !== SALT_TIDE_MAP ||
      !validId(o.worldSaveId) || !validId(o.saveEpoch) || !Array.isArray(o.authorizedActors) ||
      o.authorizedActors.length < 1 || o.authorizedActors.length > 4 || !Array.from(o.authorizedActors).every(validId) ||
      new Set(o.authorizedActors).size !== o.authorizedActors.length) throw new Error('Explicit isolated Salt Tide scope required');
  const { contentKey, mapVersion, worldSaveId, saveEpoch, entry } = o;
  const scope = Object.freeze({ contentKey, mapVersion, worldSaveId, saveEpoch, entry, chapter: SALT_TIDE_CHAPTER });
  const scene = buildSaltTideStraitScene();
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < scene.width && y < scene.height;
  const world = new WorldSim({
    sizeCells: scene.engineSize, roomId: JSON.stringify([o.mode, contentKey, mapVersion, worldSaveId, saveEpoch]),
    seed: 748, collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x, y) => inside(x, y) ? SALT_TIDE_CHAPTER : null,
    biomeAt: (x, y) => inside(x, y) ? 'OASIS' : null,
  });
  for (let y = 0; y < scene.engineSize; y++) {
    for (let x = 0; x < scene.engineSize; x++) world.setCell(x, y, scene.tiles[y * scene.engineSize + x]!);
  }
  const members = new Map<SaltTideSeat, Member>();
  const [sx, sy] = SALT_TIDE_NODES[entry];
  const seats = Object.freeze(Array.from(o.authorizedActors, (actor, i) => {
    const seat: SaltTideSeat = Object.freeze({ [seatId]: true as const });
    world.addPlayer(actor, sx + 0.5 + (i % 2) * 0.25, sy + 0.5 + Math.floor(i / 2) * 0.25);
    members.set(seat, { actor, gaugeSeen: false, bankSeen: false, trial: null, receipt: null });
    return Object.freeze({ actor, seat });
  }));
  function near(m: Member, site: Site) {
    const p = world.playerPosition(m.actor);
    if (!p || p.z !== 0) return false;
    const hx = Math.floor(p.x), hy = Math.floor(p.y);
    const { anchor, at: [x, y], obj } = SALT_TIDE_SITES[site];
    const [ax, ay] = SALT_TIDE_NODES[anchor];
    if (!inside(hx, hy) || Math.abs(hx - ax) > 2 || Math.abs(hy - ay) > 2) return false;
    const t = world.grid.fieldsAt(hx, hy);
    return t.elev === Elevation.GROUND && t.base === BaseFluid.GRASS && t.floor === 2 && t.obj === 0 &&
      world.blockAt(x, y) === obj && Math.hypot(p.x - x - 0.5, p.y - y - 0.5) <= 2.35 &&
      // Skip only the verified target so a solid fixture cannot bypass intervening blockers.
      !losBlocked(p.x, p.y, x + 0.5, y + 0.5,
        (a, b) => !inside(a, b) || ((a !== x || b !== y) && isSolidObj(world.blockAt(a, b))));
  }
  function owned(m: Member, hold: SaltTideTrial) { return m.trial?.hold === hold ? m.trial : null; }
  return Object.freeze({
    scope, seats,
    view(seat: SaltTideSeat) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      return { status: 'view' as const, position: world.playerPosition(m.actor), postedDesk: 'notice' as const,
        gaugeSeen: m.gaugeSeen, bankSeen: m.bankSeen, phase: m.trial?.phase ?? null, receiptSigned: m.receipt !== null };
    },
    move(seat: SaltTideSeat, dx: number, dy: number) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > 0.5) return deny('invalid-probe');
      const p = world.playerPosition(m.actor)!;
      const moved = world.applyPlayerMove(m.actor, p.x + dx, p.y + dy);
      return { status: moved ? 'moved' as const : 'blocked' as const, position: world.playerPosition(m.actor) };
    },
    readShoreMarker(seat: SaltTideSeat, marker: 'closed-gauge' | 'safe-high-bank') {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (marker !== 'closed-gauge' && marker !== 'safe-high-bank') return deny('invalid-marker');
      if (!near(m, marker === 'closed-gauge' ? 'gauge' : 'highBank')) return deny('out-of-reach');
      if (marker === 'closed-gauge') {
        if (world.grid.fieldsAt(41, 46).elev !== Elevation.DEEP) return deny('unverified-shore');
        m.gaugeSeen = true;
      } else m.bankSeen = true;
      return { status: 'shore-marker' as const, marker };
    },
    takeTrial(seat: SaltTideSeat) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!m.gaugeSeen || !m.bankSeen || m.receipt) return deny('wrong-phase');
      if (!near(m, 'notice')) return deny('out-of-reach');
      m.trial ??= { hold: Object.freeze({ [trialId]: true as const }), read: new Set(), phase: 'checked-out' };
      return { status: 'trial-checked-out' as const, hold: m.trial.hold };
    },
    cancelTrial(seat: SaltTideSeat, hold: SaltTideTrial) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!owned(m, hold) || m.receipt) return deny('stale-trial');
      if (!near(m, 'notice')) return deny('out-of-reach');
      m.trial = null;
      return { status: 'trial-cancelled' as const };
    },
    readLight(seat: SaltTideSeat, hold: SaltTideTrial, tower: Tower) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (tower !== 'headland' && tower !== 'island') return deny('invalid-tower');
      const t = owned(m, hold);
      if (!t || m.receipt) return deny('stale-trial');
      if (!near(m, tower)) return deny('out-of-reach');
      t.read.add(tower);
      if (tower === 'island' && t.phase === 'outbound') t.phase = 'received-island';
      if (tower === 'headland' && t.phase === 'reply-staged') t.phase = 'received-headland';
      const observed = tower === 'island' && ['received-island', 'reply-staged', 'received-headland'].includes(t.phase)
        ? 'ring-out' as const : tower === 'headland' && t.phase === 'received-headland' ? 'triangle-back' as const : null;
      return { status: 'observed-at-tower' as const, tower, marker: { ...expected[tower] }, observed };
    },
    setLight(seat: SaltTideSeat, hold: SaltTideTrial, tower: Tower, shape: Motif) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (tower !== 'headland' && tower !== 'island') return deny('invalid-tower');
      const t = owned(m, hold);
      if (!t || m.receipt) return deny('stale-trial');
      if (!near(m, tower)) return deny('out-of-reach');
      if (!t.read.has(tower)) return deny('marker-not-read');
      if (shape !== expected[tower].shape) return deny('wrong-shape');
      if (tower === 'headland' && t.phase === 'checked-out') t.phase = 'outbound';
      else if (tower === 'island' && t.phase === 'received-island') t.phase = 'reply-staged';
      else return deny('wrong-phase');
      return { status: 'private-light-staged' as const, tower, shape };
    },
    signRehearsal(seat: SaltTideSeat, hold: SaltTideTrial) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const t = owned(m, hold);
      if (!t) return deny('stale-trial');
      if (t.phase !== 'received-headland') return deny('wrong-phase');
      if (!near(m, 'headland')) return deny('out-of-reach');
      m.receipt ??= Object.freeze({ [receiptId]: true as const });
      return { status: 'private-beacon-rehearsal' as const, key: SALT_TIDE_EVIDENCE, receipt: m.receipt };
    },
    readReceipt(seat: SaltTideSeat, receipt: SaltTideReceipt) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      return m.receipt !== null && m.receipt === receipt
        ? { status: 'private-beacon-rehearsal' as const, key: SALT_TIDE_EVIDENCE, receipt: m.receipt }
        : deny('stale-receipt');
    },
  });
}

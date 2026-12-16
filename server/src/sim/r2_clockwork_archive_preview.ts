import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { buildClockworkArchiveScene, ARCHIVE_CHAPTER, ARCHIVE_CONTENT, ARCHIVE_MAP, ARCHIVE_NODES,
  ARCHIVE_REHEARSAL, ARCHIVE_SAMPLES, ARCHIVE_SITES } from '../world/chapters/clockwork_archive_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

type Entry = 'freight' | 'landing';
type Sample = keyof typeof ARCHIVE_SAMPLES;
type Site = keyof typeof ARCHIVE_SITES;
type Marks = Readonly<{ first: 'square' | 'ring'; second: 'square' | 'ring' }>;
function alignmentOf(a: Marks, b: Marks) {
  if (a.first === b.first && a.second === b.second) return 'same-slot';
  if (a.first === b.second && a.second === b.first) return 'offset-slot';
  return null;
}
export interface ClockworkArchivePreviewOptions {
  readonly mode: 'in-process-clockwork-archive';
  readonly backend: 'memory';
  readonly entry: Entry;
  readonly contentKey: typeof ARCHIVE_CONTENT;
  readonly mapVersion: typeof ARCHIVE_MAP;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}
const seatTag = Symbol('archive-seat'), kitTag = Symbol('archive-folio'), resultTag = Symbol('archive-rehearsal');
export interface ArchiveSeat { readonly [seatTag]: true }
export interface ArchiveKit { readonly [kitTag]: true }
export interface ArchiveReceipt { readonly [resultTag]: true }
const optionKeys = ['mode', 'backend', 'entry', 'contentKey', 'mapVersion', 'worldSaveId', 'saveEpoch', 'authorizedActors'];
const validId = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(s);
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
interface Trial {
  readonly kit: ArchiveKit;
  readonly observed: Set<Sample>;
  compared: boolean;
  returnedThroughRelief: boolean;
}
interface Member {
  readonly actor: string;
  trial: Trial | null;
  receipt: ArchiveReceipt | null;
}

/** Fixture only: no formal archive authority, world clock, relay circuit or mainline proof. */
export function createClockworkArchivePreview(o: ClockworkArchivePreviewOptions) {
  if (!o || typeof o !== 'object' || Object.keys(o).length !== optionKeys.length ||
      !optionKeys.every(k => Object.hasOwn(o, k)) || o.mode !== 'in-process-clockwork-archive' || o.backend !== 'memory' ||
      (o.entry !== 'freight' && o.entry !== 'landing') || o.contentKey !== ARCHIVE_CONTENT || o.mapVersion !== ARCHIVE_MAP ||
      !validId(o.worldSaveId) || !validId(o.saveEpoch) || !Array.isArray(o.authorizedActors) ||
      o.authorizedActors.length < 1 || o.authorizedActors.length > 4 || !Array.from(o.authorizedActors).every(validId) ||
      new Set(o.authorizedActors).size !== o.authorizedActors.length) throw new Error('Explicit isolated Archive foyer required');
  const { contentKey, mapVersion, worldSaveId, saveEpoch, entry } = o;
  const scope = Object.freeze({ contentKey, mapVersion, worldSaveId, saveEpoch, entry, chapter: ARCHIVE_CHAPTER });
  const layout = buildClockworkArchiveScene();
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < layout.width && y < layout.height;
  const world = new WorldSim({
    sizeCells: layout.engineSize, roomId: JSON.stringify([o.mode, contentKey, mapVersion, worldSaveId, saveEpoch]),
    seed: 756, collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x, y) => inside(x, y) ? ARCHIVE_CHAPTER : null,
    biomeAt: () => null,
  });
  for (let y = 0; y < layout.engineSize; y++) {
    for (let x = 0; x < layout.engineSize; x++) world.setCell(x, y, layout.tiles[y * layout.engineSize + x]!);
  }
  const members = new Map<ArchiveSeat, Member>();
  const [sx, sy] = ARCHIVE_NODES[entry];
  const seats = Object.freeze(Array.from(o.authorizedActors, (actor, i) => {
    const seat: ArchiveSeat = Object.freeze({ [seatTag]: true as const });
    world.addPlayer(actor, sx + 0.5 + (i % 2) * 0.25, sy + 0.5 + Math.floor(i / 2) * 0.25);
    members.set(seat, { actor, trial: null, receipt: null });
    return Object.freeze({ actor, seat });
  }));
  function near(m: Member, site: Site) {
    const p = world.playerPosition(m.actor);
    if (!p || p.z !== 0 || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
    const hx = Math.floor(p.x), hy = Math.floor(p.y);
    const { pos: [x, y], anchor, obj } = ARCHIVE_SITES[site];
    const [ax, ay] = ARCHIVE_NODES[anchor];
    if (!inside(hx, hy) || !inside(x, y) || Math.abs(hx - ax) > 2 || Math.abs(hy - ay) > 2) return false;
    const t = world.grid.fieldsAt(hx, hy);
    if (t.elev !== Elevation.GROUND || t.base !== BaseFluid.GRASS || t.floor !== 2 || t.obj !== 0 ||
        world.blockAt(x, y) !== obj || Math.hypot(p.x - x - 0.5, p.y - y - 0.5) > 2.35) return false;
    // Shared LOS treats a solid endpoint as immediately clear. Exempt only
    // this already authenticated fixture, preserving intervening blockers.
    return !losBlocked(p.x, p.y, x + 0.5, y + 0.5, (a, b) =>
      !inside(a, b) || ((a !== x || b !== y) && isSolidObj(world.blockAt(a, b))));
  }
  const trialOf = (m: Member, kit: ArchiveKit) => m.trial?.kit === kit ? m.trial : null;
  const receiptResult = (receipt: ArchiveReceipt) =>
    ({ status: 'private-foyer-sorting-rehearsal' as const, key: ARCHIVE_REHEARSAL, receipt });
  return Object.freeze({
    scope, seats,
    view(seat: ArchiveSeat) {
      const m = members.get(seat);
      return m ? { status: 'view' as const, position: world.playerPosition(m.actor),
        compared: m.trial?.compared ?? false, receiptSigned: m.receipt !== null } : deny('foreign-seat');
    },
    move(seat: ArchiveSeat, dx: number, dy: number) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > 0.5) return deny('invalid-probe');
      const p = world.playerPosition(m.actor)!;
      const moved = world.applyPlayerMove(m.actor, p.x + dx, p.y + dy);
      return { status: moved ? 'moved' as const : 'blocked' as const, position: world.playerPosition(m.actor) };
    },
    checkout(seat: ArchiveSeat) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (m.receipt) return deny('already-signed');
      if (!near(m, entry)) return deny('out-of-reach');
      m.trial ??= { kit: Object.freeze({ [kitTag]: true as const }), observed: new Set(), compared: false, returnedThroughRelief: false };
      return { status: 'sample-folio-checked-out' as const, kit: m.trial.kit };
    },
    readSample(seat: ArchiveSeat, kit: ArchiveKit, sample: Sample) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (sample !== 'roster' && sample !== 'reading') return deny('invalid-sample');
      const t = trialOf(m, kit);
      if (!t || m.receipt) return deny('stale-folio');
      if (!near(m, sample)) return deny('out-of-reach');
      t.observed.add(sample);
      return { status: 'observed-public-teaching-page' as const, sample, page: { ...ARCHIVE_SAMPLES[sample] } };
    },
    compareAtManualRelay(seat: ArchiveSeat, kit: ArchiveKit, alignment: 'same-slot' | 'offset-slot') {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const t = trialOf(m, kit);
      if (!t || m.receipt) return deny('stale-folio');
      if (!near(m, 'relay')) return deny('out-of-reach');
      if (t.observed.size !== 2) return deny('need-both-samples');
      const expected = alignmentOf(ARCHIVE_SAMPLES.roster, ARCHIVE_SAMPLES.reading);
      if (expected === null || alignment !== expected) return deny('mismatched-arrangement');
      t.compared = true;
      return { status: 'teaching-pattern-aligned' as const, alignment };
    },
    checkReliefWalk(seat: ArchiveSeat, kit: ArchiveKit) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const t = trialOf(m, kit);
      if (!t || m.receipt) return deny('stale-folio');
      if (!near(m, 'relief')) return deny('out-of-reach');
      if (!t.compared) return deny('need-manual-comparison');
      t.returnedThroughRelief = true;
      return { status: 'relief-marker-checked' as const };
    },
    returnFolio(seat: ArchiveSeat, kit: ArchiveKit) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const t = trialOf(m, kit);
      if (!t || m.receipt) return deny('stale-folio');
      if (!near(m, entry)) return deny('out-of-reach');
      m.trial = null;
      return { status: 'sample-folio-returned' as const };
    },
    signRehearsal(seat: ArchiveSeat, kit: ArchiveKit) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const t = trialOf(m, kit);
      if (!t) return deny('stale-folio');
      if (!near(m, entry)) return deny('out-of-reach');
      if (!t.compared || !t.returnedThroughRelief) return deny('incomplete-practice');
      m.receipt ??= Object.freeze({ [resultTag]: true as const });
      return receiptResult(m.receipt);
    },
    readRehearsal(seat: ArchiveSeat, receipt: ArchiveReceipt) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      return m.receipt !== null && m.receipt === receipt ? receiptResult(m.receipt) : deny('stale-receipt');
    },
  });
}

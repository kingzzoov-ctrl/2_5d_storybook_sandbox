import { slideMove, type CellReader } from '../../../shared/world/passable.ts';

export const DAWN_COUNCIL_PERSON = 'r2-dawn-town-aling';
const RATE = 4; // One quarter-cell per four actual WorldSim frames.
const STEP = 0.25;
const EPISODE = 720; // Accelerated authored rehearsal, not the world's day clock.
const PATROL_AT = 160;
const LEAVE_AT = 400;
const LISTEN_FRAMES = 8;
type Cell = readonly [number, number];
type Phase = 'morning' | 'patrol' | 'off-duty';

/** An actual per-frame NpcLive hook over the host's collision tiles, not
 * the old random roster, a player body, or a position/time supplied by chat.
 * Track a single authored corridor. An obstruction defers service instead
 * of teleporting; the separate role resolver can keep its public notice. */
export function createDawnCouncilSchedule(path: readonly Cell[], fountain: Cell, tiles: CellReader) {
  const steps: { x: number; y: number }[] = [];
  for (const [index, [cx, cy]] of path.entries()) {
    if (!Number.isSafeInteger(cx) || !Number.isSafeInteger(cy) || cx < 0 || cy < 0) throw new Error('Invalid council route');
    const x = cx + .5, y = cy + .5;
    if (index === 0) steps.push({ x, y });
    else {
      const from = steps.at(-1)!;
      const dx = x - from.x, dy = y - from.y;
      if ((dx === 0) === (dy === 0)) throw new Error('Council route must be orthogonal');
      const n = Math.abs(dx + dy) / STEP;
      for (let i = 1; i <= n; i++) steps.push({ x: from.x + dx * i / n, y: from.y + dy * i / n });
    }
  }
  const fountainAt = steps.findIndex(p => p.x === fountain[0] + .5 && p.y === fountain[1] + .5);
  if (fountainAt <= 0 || fountainAt >= steps.length - 1) throw new Error('Authored fountain missing from patrol');
  let cursor = 0, frame = 0, stopped = false, holdUntil = 0, heardCycle = -1;
  function phase(): Phase {
    const t = frame % EPISODE;
    return t < PATROL_AT ? 'morning' : t < LEAVE_AT ? 'patrol' : 'off-duty';
  }
  const onDuty = () => phase() === 'morning' && cursor === fountainAt && !stopped;
  function wirePosition() {
    const p = steps[cursor]!;
    // WorldSim's NpcLiveHook uses the older corner-based position channel.
    return { id: DAWN_COUNCIL_PERSON, x: p.x - .5, y: p.y - .5 };
  }
  return Object.freeze({
    tick(next: number) {
      if (!Number.isSafeInteger(next) || next !== frame + 1) return;
      frame = next;
      if (frame % RATE !== 0) return;
      const p = phase();
      const target = p === 'morning' ? fountainAt : p === 'patrol' ? steps.length - 1 : 0;
      if (target === cursor || (p === 'morning' && frame < holdUntil)) return;
      const to = cursor + Math.sign(target - cursor);
      const from = steps[cursor]!, dest = steps[to]!;
      const moved = slideMove(from.x, from.y, dest.x, dest.y, .24, 0, tiles);
      stopped = moved.blocked || moved.x !== dest.x || moved.y !== dest.y;
      if (!stopped) cursor = to;
    },
    wirePositions: () => [wirePosition()],
    nearestWire(x: number, y: number, radius: number) {
      const p = wirePosition();
      return Number.isFinite(radius) && radius >= 0 && Math.hypot(p.x - x, p.y - y) <= radius ? p : null;
    },
    engage(personId: string) {
      if (personId !== DAWN_COUNCIL_PERSON || !onDuty()) return false;
      const cycle = Math.floor(frame / EPISODE);
      if (heardCycle === cycle) return false; // Never extends the shared stop.
      heardCycle = cycle;
      holdUntil = Math.min(frame + LISTEN_FRAMES, cycle * EPISODE + PATROL_AT);
      return true;
    },
    snapshot() {
      return Object.freeze({ frame, phase: phase(), onDuty: onDuty(), blocked: stopped, holdUntil,
        position: Object.freeze({ ...steps[cursor]!, z: 0 }) });
    },
  });
}

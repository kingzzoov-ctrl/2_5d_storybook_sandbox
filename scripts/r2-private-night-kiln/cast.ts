/**
 * R2 opt-in encounter clock. A cast is one immutable object, not regenerated
 * on the hit frame. Only the trusted native driver may advance the clock.
 * Only a trusted local delivery receipt arms a strike. A read is not delivery
 * and a local delivery is not evidence a future remote browser painted it.
 */
import { TICK_HZ } from '../../shared/types/physics.ts';
import { WarnShape, type WarnGeom } from '../../server/src/mobs/geometry.ts';

const MIN_LEAD_FRAMES = Math.ceil(0.8 * TICK_HZ);
const validFrame = (n: number) => Number.isSafeInteger(n) && n >= 0;
const staticShape = (g: WarnGeom) =>
  (g.kind === WarnShape.CIRCLE || g.kind === WarnShape.RING || g.kind === WarnShape.RECT) &&
  [g.cx, g.cy, g.radius, g.innerRadius, g.centerDeg, g.halfLen, g.halfWidth, g.z,
    g.zTolerance, g.warnSec].every(Number.isFinite) &&
  g.radius > 0 && g.innerRadius >= 0 && g.innerRadius < g.radius && g.zTolerance >= 0 &&
  (g.kind !== WarnShape.RECT || (g.halfLen > 0 && g.halfWidth > 0));

export type LocalCastWarning = Readonly<{
  sequence: number; cue: string; issuedFrame: number; impactFrame: number;
  zones: readonly Readonly<WarnGeom>[];
}>;
export type LocalCastImpact =
  | Readonly<{ kind: 'strike'; warning: LocalCastWarning }>
  | Readonly<{ kind: 'cancelled'; warning: LocalCastWarning }>;

export function createR2LocalCastClock() {
  let sequence = 0, lastFrame = -1;
  let pending: {
    warning: LocalCastWarning; audience: object; timelyDelivery: boolean;
  } | null = null;
  return Object.freeze({
    issue(frame: number, audience: object, cue: string, leadFrames: number, zones: readonly WarnGeom[]) {
      if (pending !== null || frame !== lastFrame || !validFrame(frame) ||
          cue.length === 0 || zones.length < 1 || zones.length > 4 || !validFrame(leadFrames) ||
          leadFrames < MIN_LEAD_FRAMES || leadFrames > TICK_HZ * 5 ||
          !validFrame(frame + leadFrames) || !validFrame(sequence + 1) || !zones.every(staticShape)) return null;
      const warning: LocalCastWarning = Object.freeze({
        sequence: ++sequence, cue, issuedFrame: frame, impactFrame: frame + leadFrames,
        zones: Object.freeze(zones.map(g => Object.freeze({ ...g, warnSec: leadFrames / TICK_HZ }))),
      });
      pending = { warning, audience, timelyDelivery: false };
      return warning;
    },
    read(frame: number, audience: object): LocalCastWarning | null {
      if (pending === null || pending.audience !== audience || frame !== lastFrame ||
          frame < pending.warning.issuedFrame || frame >= pending.warning.impactFrame) return null;
      return pending.warning;
    },
    delivered(frame: number, audience: object, warning: LocalCastWarning): boolean {
      if (pending === null || pending.audience !== audience || pending.warning !== warning ||
          frame !== lastFrame || frame < warning.issuedFrame || warning.impactFrame - frame < MIN_LEAD_FRAMES) return false;
      pending.timelyDelivery = true;
      return true;
    },
    advance(frame: number, audience: object | null): LocalCastImpact | null {
      if (!validFrame(frame) || frame <= lastFrame) return null;
      const skipped = lastFrame >= 0 && frame !== lastFrame + 1;
      lastFrame = frame;
      if (pending === null) return null;
      const old = pending;
      if (skipped || audience !== old.audience || frame >= old.warning.impactFrame) {
        pending = null;
        if (!skipped && audience === old.audience && frame === old.warning.impactFrame && old.timelyDelivery)
          return Object.freeze({ kind: 'strike' as const, warning: old.warning });
        return Object.freeze({ kind: 'cancelled' as const, warning: old.warning });
      }
      return null;
    },
    cancel() { pending = null; },
  });
}

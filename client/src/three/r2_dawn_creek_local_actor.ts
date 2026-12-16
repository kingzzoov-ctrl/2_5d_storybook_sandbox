import { bindDawnCreekLocalControls, type DawnCreekControlAction, type DawnCreekControlPort } from '../net/r2_dawn_creek_local_controls.ts';
import type { KeyboardEventTarget } from '../net/input.ts';
import type { R2AtlasPngDecoder } from './r2_actor_atlas.ts';
import { createR2ActorSpriteStage, type R2ActorArtMount, type R2ActorSpriteStage } from './r2_actor_sprite_stage.ts';

type Area = 'dawn-town' | 'creek-bay';
type Direction = 'N' | 'E' | 'S' | 'W';
type StageRoot = R2ActorSpriteStage['group'];
type Point = Readonly<{ x: number; y: number; z: number }>;
interface Root {
  add(group: StageRoot): unknown;
}
interface LocalActorArt {
  readonly three: unknown;
  readonly manifest: unknown;
  readonly png: Readonly<{ human: Uint8Array; creatures: Uint8Array }>;
  readonly decode: R2AtlasPngDecoder;
  /** Installer-owned Three scene roots, not selected by an input event. */
  readonly roots: Readonly<Record<Area, Root>>;
}
type Visual = Readonly<{ status: 'shown'; area: Area; visit: number; ack: number; direction: Direction; foot: Point }> |
  Readonly<{ status: 'hidden'; reason: 'no-body' | 'unavailable-art' | 'closed' }>;
const MODE = 'in-process-dawn-creek-actor@1';
const SIZE = 1;
const boundPorts = new WeakSet<DawnCreekControlPort>();
const hidden = (reason: Extract<Visual, { status: 'hidden' }>['reason']): Visual =>
  Object.freeze({ status: 'hidden' as const, reason });

/**
 * Explicit, detached engineering assembly for one installer-bound #754
 * session. Owns one #755 sprite group; it never creates a scene, loads art
 * from a URL, or reads the legacy world. No client-authored poses, coordinates,
 * room IDs, or player IDs enter the sprite mapping.
 */
export async function bindDawnCreekLocalActor(
  mode: typeof MODE, port: DawnCreekControlPort, keyboard: KeyboardEventTarget, art: LocalActorArt,
) {
  if (mode !== MODE) throw new Error('Explicit Dawn/Creek actor installer required');
  const townRoot = art.roots['dawn-town'], creekRoot = art.roots['creek-bay'];
  if (!townRoot || !creekRoot || townRoot === creekRoot ||
      typeof townRoot.add !== 'function' || typeof creekRoot.add !== 'function') {
    throw new Error('Distinct Dawn/Creek actor roots required');
  }
  if (boundPorts.has(port) || port.read().status !== 'live') return null;
  // Reserve before decoding: two concurrent mounts must not bind two input
  // sources or attach a second sprite for the very same local connection.
  boundPorts.add(port);
  let stage: R2ActorSpriteStage | null;
  try {
    stage = await createR2ActorSpriteStage(art.three, art.manifest, art.png, art.decode);
  } catch (error) {
    boundPorts.delete(port);
    throw error;
  }
  if (!stage || port.read().status !== 'live') {
    stage?.dispose();
    boundPorts.delete(port);
    return null; // Nothing mounted or bound; port still belongs to installer.
  }
  const actorStage = stage;
  let controls: ReturnType<typeof bindDawnCreekLocalControls>;
  try {
    controls = bindDawnCreekLocalControls(port, keyboard);
  } catch (error) {
    actorStage.dispose();
    boundPorts.delete(port);
    throw error;
  }
  let disposed = false;
  let mount: R2ActorArtMount | null = null;
  let current: Visual = hidden('no-body');

  function clear() {
    if (mount) actorStage.unmount(mount);
    mount = null;
    actorStage.group.removeFromParent();
  }
  function reconcile(): Visual {
    if (disposed) return current;
    const frame = port.read();
    if (frame.status !== 'live' || frame.position === null) {
      clear();
      return current = hidden('no-body');
    }
    const { area, visit, ack, position } = frame;
    // #754 exports the actual WorldSim body center in cell units (already
    // includes the spawn half-cell). X/Y are the ground axes, Z is the
    // authoritative height; do not reuse v1's grid-corner marker +0.5.
    const { x, y, z } = position;
    const foot = Object.freeze({ x, y, z });
    const attached = current.status === 'shown' && current.area === area;
    let direction: Direction = current.status === 'shown' ? current.direction : 'S';
    if (current.status === 'shown' && current.area === area && current.visit === visit) {
      const dx = x - current.foot.x, dy = y - current.foot.y;
      if (dx !== 0 || dy !== 0) direction = Math.abs(dx) >= Math.abs(dy)
        ? (dx < 0 ? 'W' : 'E') : (dy < 0 ? 'N' : 'S');
    }

    // One group enters only the current area. Detach before setting the new
    // feet so the old scene never owns an actor at the other area's location.
    if (!attached) actorStage.group.removeFromParent();
    if (mount && current.status === 'shown' && current.direction !== direction) {
      actorStage.unmount(mount);
      mount = null;
    }
    if (!mount) mount = actorStage.mount({
      source: 'r2-reviewed-static-art', kind: 'human',
      look: { stage: 'ADULT', look: 'tide', direction, pose: 'idle', physicalHand: null },
    }, foot, SIZE);
    else if (!actorStage.move(mount, foot)) {
      clear();
      return current = hidden('no-body');
    }
    if (!mount) {
      clear();
      return current = hidden('unavailable-art');
    }
    if (!attached) (area === 'dawn-town' ? townRoot : creekRoot).add(actorStage.group);
    return current = Object.freeze({ status: 'shown', area, visit, ack, direction, foot });
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    try { controls.dispose(); } finally {
      actorStage.dispose();
      boundPorts.delete(port);
      mount = null;
      current = hidden('closed');
    }
  }
  try { reconcile(); } catch (error) { dispose(); throw error; }
  return Object.freeze({
    reconcile,
    sample() { const reply = controls.sample(); reconcile(); return reply; },
    action(op: DawnCreekControlAction) { const reply = controls.action(op); reconcile(); return reply; },
    startStick: controls.startStick, moveStick: controls.moveStick, endStick: controls.endStick,
    dispose,
  });
}

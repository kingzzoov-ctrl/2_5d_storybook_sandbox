import { RoomStatus } from '../db/repo.ts';
import type { RoomRuntime } from '../net/room.ts';
import { ORCHARD_SITES, type OrchardCell } from '../world/chapters/orchard_valley_scene.ts';
import { worldToChunk, type Chunk, type PlacedObjectRef, type WorldToChunk } from '../world/chunk.ts';
import type { WorldSim } from './world_sim.ts';

export type OrchardMillWheel = 'M' | 'N';
export type OrchardMillLease = Readonly<{ wheel: OrchardMillWheel }>;
export type OrchardMillReading =
  | Readonly<{ status: 'missing' }>
  | Readonly<{ status: 'present-disabled'; lease: OrchardMillLease }>;

type Part = Readonly<WorldToChunk & { chunk: Chunk; ref: PlacedObjectRef }>;
const missing = Object.freeze({ status: 'missing' as const });

/** Trusted high-bank installation only. No driver or material state is installed here. */
export function installOrchardMillDevices(room: RoomRuntime, world: WorldSim, isOpen: () => boolean) {
  const grid = world.grid;
  let retired = false;
  function sameHost(): boolean {
    return !retired && room.status !== RoomStatus.CLOSED && room.worldSaveHost === world && world.grid === grid;
  }
  if (!sameHost()) return null;

  const owned: Part[] = [];
  function pin(site: Readonly<{ at: OrchardCell; obj: number }>): Part | null {
    const pos = worldToChunk(...site.at), chunk = grid.getChunk(pos.cx, pos.cy);
    if (!chunk) return null;
    const ref = chunk.pinPlacedObject(pos.lx, pos.ly, site.obj);
    if (!ref) return null;
    const part = { ...pos, chunk, ref };
    owned.push(part);
    return part;
  }
  function retire(): void {
    if (retired) return;
    retired = true;
    for (const p of owned) p.chunk.revokePlacedObject(p.lx, p.ly, p.ref);
    owned.length = 0;
  }
  const westMill = pin(ORCHARD_SITES.westMill), westScale = pin(ORCHARD_SITES.westScale);
  const eastMill = pin(ORCHARD_SITES.eastMill), eastScale = pin(ORCHARD_SITES.eastScale);
  if (!westMill || !westScale || !eastMill || !eastScale) {
    retire();
    return null;
  }

  function pair(wheel: OrchardMillWheel, mill: Part, scale: Part) {
    const lease = Object.freeze({ wheel });
    return { mill, scale, lease, disabled: Object.freeze({ status: 'present-disabled' as const, lease }) };
  }
  const west = pair('M', westMill, westScale), east = pair('N', eastMill, eastScale);

  function presence(p: Part): 'present' | 'missing' | null {
    if (grid.getChunk(p.cx, p.cy) !== p.chunk) return null;
    if (p.chunk.layer(p.lx, p.ly, 'OBJ') !== p.ref.itemId) return 'missing';
    return p.chunk.keepsPlacedObject(p.lx, p.ly, p.ref) ? 'present' : null;
  }
  function read(wheel: OrchardMillWheel): OrchardMillReading | null {
    const p = wheel === 'M' ? west : wheel === 'N' ? east : null;
    if (!p || !sameHost()) return null;
    const beforeMill = presence(p.mill), beforeScale = presence(p.scale);
    if (beforeMill === null || beforeScale === null) return null;
    let open: boolean;
    try { open = isOpen(); } catch { return null; }
    if (open !== true || !sameHost()) return null;
    const mill = presence(p.mill), scale = presence(p.scale);
    if (mill !== beforeMill || scale !== beforeScale) return null;
    // Disabled means no native driver installed, not zero load or stopped water.
    return mill === 'missing' || scale === 'missing' ? missing : p.disabled;
  }
  function keeps(lease: OrchardMillLease): boolean {
    const p = lease === west.lease ? west : lease === east.lease ? east : null;
    return p !== null && read(p.lease.wheel)?.status === 'present-disabled';
  }
  return Object.freeze({ readOnly: Object.freeze({ read, keeps }), retire });
}

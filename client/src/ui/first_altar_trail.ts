/** Ordinary phone step six. Look back from the original dry altar rim
 * through this welcome's already displayed terrain. No movement or actions. */
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { CHUNK_SIZE, unpackTile } from '../../../shared/types/tile.ts';
import { terrainChunkKey } from '../../../shared/net/terrain.ts';
import { Landmark } from '../../../shared/world/landmarks.ts';
import { floorSlotOfId } from '../../../shared/world/design.ts';
import { blockedAt, canEnter, groundZOf, isFluidBase, isSolidObj, slideMove,
  type CellReader, type CellView } from '../../../shared/world/passable.ts';
import type { ClientChunkStore, StoredChunk } from '../net/chunk_store.ts';

type Point = Readonly<{ x: number; y: number }>;
type Foot = Point & { readonly z: number };
type Terrain = Pick<ClientChunkStore, 'get'>;
type Display = Pick<ClientChunkStore, 'get' | 'dirty'>;
type Court = Point & { readonly deckZ: number };
export type AltarLeg = Readonly<{ dx: number; dy: number; steps: number }>;

// Half-open windows around the original town/altar and the southern road
// through (264,336) to the dessert house. Their overlap is one search:
// changing windows at a junction must not send the player back and forth.
const town = { left: 199, top: 248, right: 269, bottom: 327 };
const south = { left: 240, top: 272, right: 288, bottom: 400 };
// The original 30 chunks also contain 453 cells of the new south road.
// Keep all 5,983 cells within one HUD update. A stable full map needs at
// most two updates to expand both windows (10,079 cells in their union).
const expansionLimit = 6000;
const { left, top } = town, width = south.right - left, height = south.bottom - top;
const index = (x: number, y: number) => (y - top) * width + x - left;
const inside = (x: number, y: number) =>
  (x >= left && x < town.right && y >= top && y < town.bottom) ||
  (x >= south.left && x < south.right && y >= south.top && y < south.bottom);
const center = (i: number) => ({ x: left + i % width + .5, y: top + Math.floor(i / width) + .5 });
const dry = (c: CellView | null): c is CellView =>
  c !== null && groundZOf(c) >= 0 && !isFluidBase(c.base) && !isSolidObj(c.obj);

function clearStep(a: Point, b: Point, read: CellReader): boolean {
  const from = read(Math.floor(a.x), Math.floor(a.y)), to = read(Math.floor(b.x), Math.floor(b.y));
  if (!dry(from) || !dry(to)) return false;
  const z = groundZOf(from);
  // slideMove lets an already overlapping body escape. That exception
  // must not count as evidence that the player can walk this edge.
  if (!canEnter(from, to, z) || blockedAt(a.x, a.y, RADIUS_PLAYER, z, from, read)) return false;
  const end = slideMove(a.x, a.y, b.x, b.y, RADIUS_PLAYER, z, read);
  return !end.blocked && end.x === b.x && end.y === b.y;
}

function bothWays(a: Point, b: Point, read: CellReader): boolean {
  return clearStep(a, b, read) && clearStep(b, a, read);
}

function buildField(court: Court, range: number, get: Terrain['get']) {
  const blocks = new Map<string, StoredChunk | undefined>();
  // Pin both windows once (46 chunks including absent and dirty ones).
  // Later circle probes and incremental searches must never mix frames.
  for (const area of [town, south]) {
    for (let cy = Math.floor(area.top / CHUNK_SIZE); cy * CHUNK_SIZE < area.bottom; ++cy) {
      for (let cx = Math.floor(area.left / CHUNK_SIZE); cx * CHUNK_SIZE < area.right; ++cx) {
        const key = terrainChunkKey(cx, cy);
        if (!blocks.has(key)) blocks.set(key, get(key));
      }
    }
  }
  const cells: Array<CellView | null | undefined> = new Array(width * height);
  const read: CellReader = (x, y) => {
    if (!inside(x, y)) return null;
    const i = index(x, y);
    if (cells[i] !== undefined) return cells[i]!;
    const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE);
    const key = terrainChunkKey(cx, cy);
    const word = blocks.get(key)?.tiles[(y - cy * CHUNK_SIZE) * CHUNK_SIZE + x - cx * CHUNK_SIZE];
    const tile = word === undefined ? null : unpackTile(word);
    return cells[i] = tile && !isFluidBase(tile.base) ? tile : null;
  };
  const altar = read(court.x, court.y);
  if (!altar || altar.obj !== Landmark.ALTAR || altar.floor !== floorSlotOfId(302) ||
      groundZOf(altar) !== court.deckZ) return { blocks, leg: () => null };

  // Multi-source breadth-first search. Each reachable cell points one
  // cardinal step nearer to a real stand, never to the solid landmark.
  const next = new Int32Array(width * height).fill(-1);
  const queue: number[] = [];
  for (let y = court.y - range; y <= court.y + range; ++y) {
    for (let x = court.x - range; x <= court.x + range; ++x) {
      const tile = read(x, y);
      if (!dry(tile) || groundZOf(tile) !== court.deckZ ||
          Math.hypot(x + .5 - court.x, y + .5 - court.y) > range) continue;
      const i = index(x, y);
      next[i] = i;
      queue.push(i);
    }
  }
  // A player near the rim should not pay to explore the whole south road.
  // Finish each expanded cell so that a later, farther request can resume.
  let cursor = 0;
  function reach(start: number) {
    const stop = cursor + expansionLimit;
    while (next[start] === -1 && cursor < queue.length && cursor < stop) {
      const i = queue[cursor++]!, here = cells[i]!;
      for (const j of [i - 1, i + 1, i - width, i + width]) {
        if (next[j] !== -1 || Math.abs(i % width - j % width) > 1) continue;
        const there = read(left + j % width, top + Math.floor(j / width));
        if (!dry(there) || !canEnter(here, there, groundZOf(here)) ||
            !canEnter(there, here, groundZOf(there))) continue;
        next[j] = i;
        queue.push(j);
      }
    }
  }
  // Sweep the actual candidate chain before issuing any arrow, rather
  // than sweeping every off-route cell on each terrain change. Reuse only
  // checked centre-to-centre edges, never the player's off-centre motion.
  const verified = new Uint8Array(next.length);
  const leg = (me: Foot): AltarLeg | null => {
    const x = Math.floor(me.x), y = Math.floor(me.y);
    const standing = read(x, y);
    if (!dry(standing) || groundZOf(standing) !== me.z) return null;
    const start = index(x, y);
    reach(start);
    const first = next[start]!;
    if (first < 0) return null;
    for (let i = start; next[i] !== i; i = next[i]!) {
      if (verified[i]) continue;
      if (!bothWays(center(i), center(next[i]!), read)) return null;
      verified[i] = 1;
    }
    // Quantizing the vector from an off-centre body to the next cell
    // centre could send the actual stick straight into a corner. Use one
    // map axis at a time (exact screen diagonals for this camera).
    const stride = first - start, horizontal = Math.abs(stride) === 1;
    const align = (alongX: boolean): AltarLeg | null => {
      const dx = alongX ? x + .5 - me.x : 0, dy = alongX ? 0 : y + .5 - me.y;
      if ((!dx && !dy) || !bothWays(me, {x: me.x + dx, y: me.y + dy}, read)) return null;
      return { dx, dy, steps: 0 };
    };
    // At the rim a stand's centre may already be in range but the actual
    // foot may not. Correct one axis inside this cell, without a run count.
    if (stride === 0) {
      const preferX = Math.abs(me.x - x - .5) >= Math.abs(me.y - y - .5);
      return align(preferX) ?? align(!preferX);
    }
    // Keep the actual lateral offset. Count only the consecutive steps
    // rechecked at that offset, stopping before a turn or a blocked corner.
    let here: Point = me, steps = 0;
    const target = center(first);
    for (let i = start; steps < 6 && next[i] === i + stride; i += stride) {
      const c = center(i + stride);
      const to = horizontal ? {x: c.x, y: me.y} : {x: me.x, y: c.y};
      if (!bothWays(here, to, read)) break;
      here = to;
      ++steps;
    }
    if (steps === 0) return align(!horizontal);
    return { dx: horizontal ? target.x - me.x : 0, dy: horizontal ? 0 : target.y - me.y, steps };
  };
  return { blocks, leg };
}

export function createFirstAltarTrail(court: Court, range: number) {
  let cached: { owner: object; field: ReturnType<typeof buildField> } | null = null;
  return (owner: object, me: Foot, pose: Point, terrain: Terrain, display: Display): AltarLeg | null => {
    if (![me.x, me.y, me.z, pose.x, pose.y].every(Number.isFinite) ||
        !inside(me.x, me.y) || Math.floor(me.x) !== Math.floor(pose.x) || Math.floor(me.y) !== Math.floor(pose.y) ||
        Math.hypot(me.x - court.x, me.y - court.y) <= range) return null;
    const dirty = new Set(display.dirty());
    const current = (key: string) => {
      const block = terrain.get(key);
      return block !== undefined && block === display.get(key) && !dirty.has(key) ? block : undefined;
    };
    // Include absent chunks so their arrival reopens a formerly unknown
    // frontier. A replacement with the same key and version still invalidates.
    if (cached && cached.owner === owner) {
      for (const [key, block] of cached.field.blocks) {
        if (current(key) !== block) { cached = null; break; }
      }
    }
    if (!cached || cached.owner !== owner) cached = { owner, field: buildField(court, range, current) };
    return cached.field.leg(me);
  };
}

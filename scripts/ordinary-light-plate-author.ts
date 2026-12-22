import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHUNK_SIZE, Elevation, unpackTile, withField } from '../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../shared/types/physics.ts';
import { overworld, overworldCell } from '../shared/world/overworld.ts';
import { canEnter, isFluidBase } from '../shared/world/passable.ts';
import { makeComponent } from '../server/src/wiring/components.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';

const AUTHOR_EDITION = 'ordinary-v1-light-plate-author@1';
const ITEM_ID = 401;
const COMPONENT_KIND = 'SENSOR_PLATE_LIGHT';

function reportAt(x: number, y: number) {
  const original = overworld('v1');
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) ||
      x < 1 || y < 1 || x >= original.size - 1 || y >= original.size - 1)
    throw Error('Choose an internal coordinate on the ordinary V1 design map');
  const world = new WorldSim({
    sizeCells: original.size, roomId: AUTHOR_EDITION, wiring: true,
    mobs: false, collision: true, camps: [], altars: [], archiveSink: null,
    allowFluidAdvance: () => false,
  });
  // Project the exact original V1 chunk, not a replacement dry fixture.
  // The neighbours needed for a centre-foot check are never inferred from an
  // unfinished row: its physical radius is contained inside the target cell.
  const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE);
  for (let py = cy * CHUNK_SIZE; py < (cy + 1) * CHUNK_SIZE; py++) {
    for (let px = cx * CHUNK_SIZE; px < (cx + 1) * CHUNK_SIZE; px++) {
      const tile = overworldCell(original, px, py);
      if (!tile) throw Error('Original V1 chunk is unavailable');
      world.setCell(px, py, { elev: tile.elev, base: tile.base, floor: tile.floor, obj: tile.obj });
    }
  }
  const chunk = world.grid.getChunk(cx, cy);
  if (chunk === undefined) throw Error('Original V1 chunk retained no native projection');
  const lx = x - cx * CHUNK_SIZE, ly = y - cy * CHUNK_SIZE;
  const uninstalled = chunk.get(lx, ly), originalTile = Object.freeze(unpackTile(uninstalled));
  if (originalTile.elev !== Elevation.GROUND || isFluidBase(originalTile.base) ||
      originalTile.wire !== 0 || !canEnter(null, originalTile, 0) ||
      world.blockPlacementError(x, y, ITEM_ID) !== null || world.fluid.amountAt(x, y) !== 0 ||
      world.physics.isBlockedAt(x + .5, y + .5, RADIUS_PLAYER))
    throw Error('The original design cell is not an empty dry #401 footprint');
  // This is a labelled in-memory author projection, not a paid record.
  // No player, bag, request receipt, saved graph, external output or step.
  const node = makeComponent(JSON.stringify([AUTHOR_EDITION, x, y]), ITEM_ID, x, y, { outputs: [] });
  world.setCell(x, y, { obj: ITEM_ID });
  world.wiring.addComponent(node);
  const mountedTile = Object.freeze(world.grid.fieldsAt(x, y));
  if (chunk.get(lx, ly) !== withField(uninstalled, 'obj', ITEM_ID) ||
      node.kind !== COMPONENT_KIND || node.outputs.length !== 0 || world.wiring.get(node.id) !== node)
    throw Error('The private native light plate failed its design projection');
  return Object.freeze({
    format: AUTHOR_EDITION,
    scope: 'original-design-author-only' as const,
    foot: Object.freeze({ x: x + .5, y: y + .5, z: 0 }),
    originalUninstalledTile: originalTile,
    mountedTile,
    component: Object.freeze({ id: node.id, kind: node.kind, outputs: Object.freeze([...node.outputs]) }),
    pressObserved: false as const,
    paid: false as const, saved: false as const, publicEntry: false as const,
  });
}

function main(args: readonly string[]): void {
  const x = args[1], y = args[2];
  if (args.length !== 3 || args[0] !== AUTHOR_EDITION ||
      x === undefined || y === undefined || !/^(?:0|[1-9]\d*)$/.test(x) || !/^(?:0|[1-9]\d*)$/.test(y)) {
    process.stderr.write('Usage: node scripts/ordinary-light-plate-author.ts ' + AUTHOR_EDITION + ' <x> <y>\n');
    process.exitCode = 2;
    return;
  }
  try {
    process.stdout.write(JSON.stringify(reportAt(Number(x), Number(y))) + '\n');
  } catch (e) {
    process.stderr.write('Light plate author projection refused: ' + (e instanceof Error ? e.message : String(e)) + '\n');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}

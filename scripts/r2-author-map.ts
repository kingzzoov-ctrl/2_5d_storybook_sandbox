import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TileFields } from '../shared/types/tile.ts';
import { CREEK_WINDPASS_AUTHOR_MAPS, loadR2CreekWindpassNorthTerrain } from './r2-author-creek-windpass-north-terrain.ts';

/** Explicit offline author readback, never a player entrance or a scene mutation. */
function main(args: readonly string[]): void {
  const mapVersion = args.length === 1 ? CREEK_WINDPASS_AUTHOR_MAPS.find(map => map === args[0]) : undefined;
  if (mapVersion === undefined) {
    process.stderr.write(`Usage: node scripts/r2-author-map.ts <${CREEK_WINDPASS_AUTHOR_MAPS.join('|')}>\n`);
    process.exitCode = 2;
    return;
  }

  try {
    const scene = loadR2CreekWindpassNorthTerrain({
      mode: 'in-process-creek-windpass-north-terrain@1', backend: 'memory', mapVersion,
    });
    const cells: Readonly<TileFields>[] = [];
    const water: (readonly [number, number, number])[] = [];
    for (let y = 0; y < scene.height; y += 1) {
      for (let x = 0; x < scene.width; x += 1) {
        const cell = scene.cellAt(x, y), amount = scene.amountAt(x, y);
        if (cell === null || amount === null || !Number.isSafeInteger(amount) || amount < 0) {
          throw Error(`Native author readback is incomplete at ${x},${y}`);
        }
        cells.push(cell);
        if (amount > 0) water.push([x, y, amount]);
      }
    }
    const report = {
      format: 'r2-author-map@1',
      region: scene.region, mapVersion: scene.mapVersion, underlay: scene.underlay,
      width: scene.width, height: scene.height, engineSize: scene.engineSize,
      standingFoot: scene.standingFoot, toSafety: scene.toSafety, backToFoot: scene.backToFoot,
      auxiliaryWalk: scene.auxiliaryWalk, reverseAuxiliaryWalk: scene.reverseAuxiliaryWalk,
      closedEdge: scene.closedEdge, publicEntry: scene.publicEntry,
      layout: 'rectangular-row-major', cells, water,
    };
    process.stdout.write(JSON.stringify(report) + '\n');
  } catch (error) {
    process.stderr.write(`R2 author map readback refused: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}

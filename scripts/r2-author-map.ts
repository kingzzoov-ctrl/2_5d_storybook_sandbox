import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TileFields } from '../shared/types/tile.ts';
import { CREEK_WINDPASS_AUTHOR_MAPS, loadR2CreekWindpassNorthTerrain } from './r2-author-creek-windpass-north-terrain.ts';
import { ORCHARD_COAST_AUTHOR_MAPS, loadR2OrchardCoastTerrain } from './r2-author-orchard-coast-terrain.ts';
import { KILN_SALT_MAINTENANCE_AUTHOR_MAPS, loadR2KilnSaltMaintenanceTerrain } from './r2-author-kiln-salt-maintenance-terrain.ts';
import { R2_LATE_SERVICE_AUTHOR_MAPS, loadR2LateServiceTerrain } from './r2-author-late-service-terrain.ts';

/** Explicit offline author readback, never a player entrance or a scene mutation. */
function main(args: readonly string[]): void {
  const requested = args.length === 1 ? args[0] : undefined;
  const north = CREEK_WINDPASS_AUTHOR_MAPS.find(map => map === requested);
  const coast = ORCHARD_COAST_AUTHOR_MAPS.find(map => map === requested);
  const maintenance = KILN_SALT_MAINTENANCE_AUTHOR_MAPS.find(map => map === requested);
  const lateService = R2_LATE_SERVICE_AUTHOR_MAPS.find(map => map === requested);
  const selected = north !== undefined ? {group:'north' as const,mapVersion:north} :
    coast !== undefined ? {group:'coast' as const,mapVersion:coast} :
    maintenance !== undefined ? {group:'maintenance' as const,mapVersion:maintenance} :
    lateService !== undefined ? {group:'late-service' as const,mapVersion:lateService} : null;
  if (!selected) {
    process.stderr.write(`Usage: node scripts/r2-author-map.ts <${[...CREEK_WINDPASS_AUTHOR_MAPS,...ORCHARD_COAST_AUTHOR_MAPS,...KILN_SALT_MAINTENANCE_AUTHOR_MAPS,...R2_LATE_SERVICE_AUTHOR_MAPS].join('|')}>\n`);
    process.exitCode = 2;
    return;
  }

  try {
    const scene = selected.group === 'north' ? loadR2CreekWindpassNorthTerrain({
      mode:'in-process-creek-windpass-north-terrain@1',backend:'memory',mapVersion:selected.mapVersion,
    }) : selected.group === 'coast' ? loadR2OrchardCoastTerrain({
      mode:'in-process-orchard-coast-terrain@1',backend:'memory',mapVersion:selected.mapVersion,
    }) : selected.group === 'maintenance' ? loadR2KilnSaltMaintenanceTerrain({
      mode:'in-process-kiln-salt-maintenance-terrain@1',backend:'memory',mapVersion:selected.mapVersion,
    }) : loadR2LateServiceTerrain({
      mode:'in-process-late-service-terrain@1',backend:'memory',mapVersion:selected.mapVersion,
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
      ...('coastLocal' in scene ? { coastLocal: scene.coastLocal } : {}),
      ...('maintenanceLocal' in scene ? { maintenanceLocal: scene.maintenanceLocal } : {}),
      ...('lateServiceLocal' in scene ? { lateServiceLocal: scene.lateServiceLocal } : {}),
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

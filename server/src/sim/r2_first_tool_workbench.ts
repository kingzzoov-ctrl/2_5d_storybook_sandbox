import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { createR2FirstToolLedger, type R2FirstToolLedgerStart } from '../db/r2_first_tool_ledger.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { buildDawnTownScene, DAWN_TOWN_NODES, DAWN_TOWN_SITES } from '../world/chapters/dawn_town_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { createDawnTownPreview, type DawnTownPreviewOptions } from './r2_dawn_town_preview.ts';

const MODE = 'in-process-r2-first-tool-workbench@1';
type Options = {
  readonly mode: typeof MODE;
  readonly town: DawnTownPreviewOptions;
  readonly ledger: R2FirstToolLedgerStart;
};
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });

/** Opt-in captive workbench. Uses an actual #740 body and the very same
 * immutable authored scene installed in its WorldSim. The port can't edit
 * either caller coordinates or scenery and never grants the town's story. */
export function installR2FirstToolWorkbench(options: Options, connection: SqlConnection) {
  if (!options || typeof options !== 'object' || Reflect.ownKeys(options).length !== 3 ||
      !['mode', 'town', 'ledger'].every(k => Object.hasOwn(options, k)) || options.mode !== MODE) {
    throw new Error('Explicit captive first-tool workbench required');
  }
  const { town, ledger } = options;
  const t = createDawnTownPreview(town);
  const scope = ledger.scope;
  if (!scope || scope.worldSaveId !== t.scope.worldSaveId || scope.saveEpoch !== t.scope.saveEpoch ||
      scope.contentKey !== t.scope.contentKey || scope.mapVersion !== t.scope.mapVersion ||
      !Array.isArray(ledger.authorizedActors) || ledger.authorizedActors.length !== t.seats.length ||
      new Set(ledger.authorizedActors).size !== t.seats.length ||
      !t.seats.every(row => ledger.authorizedActors.includes(row.actor))) {
    throw new Error('First-tool ledger must belong to the same town and actors');
  }

  // #740 installs this authored matrix into WorldSim once with no editor,
  // world step, placement or mutable terrain APIs exposed. Build that exact
  // static matrix here too, not a second floor/fixture design.
  const scene = buildDawnTownScene();
  const [bx, by] = DAWN_TOWN_SITES.bench.at, [ax, ay] = DAWN_TOWN_NODES.workshop;
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < scene.width && y < scene.height
    ? scene.tiles[y * scene.engineSize + x] : undefined;
  const board = at(bx, by);
  if (board?.obj !== 502 || board.elev !== Elevation.GROUND || board.base !== BaseFluid.GRASS || board.floor !== 2) {
    throw new Error('Actual authored Dawn workbench is unavailable');
  }
  const lots = createR2FirstToolLedger(connection, ledger);
  return Object.freeze(t.seats.map(({ actor, seat }) => {
    const own = lots.find(row => row.actorId === actor);
    if (!own) throw new Error('Missing own first-tool ledger');
    return Object.freeze({ actorId: actor, port: Object.freeze({
      readOwn: own.readOwn,
      position() {
        const v = t.view(seat);
        return v.status === 'view' && v.position ? { status: 'position' as const, position: v.position } : deny('no-body');
      },
      move: (dx: number, dy: number) => t.move(seat, dx, dy),
      craft() {
        const v = t.view(seat);
        if (v.status !== 'view' || !v.position || v.position.z !== 0) return deny('no-body');
        const { x, y } = v.position, cx = Math.floor(x), cy = Math.floor(y);
        const here = at(cx, cy);
        if (!here || here.base !== BaseFluid.GRASS || here.elev !== Elevation.GROUND || here.floor !== 2 ||
            here.obj !== 0 || Math.abs(cx - ax) > 2 || Math.abs(cy - ay) > 2 ||
            Math.hypot(x - bx - 0.5, y - by - 0.5) > 2.35 ||
            losBlocked(x, y, bx + 0.5, by + 0.5, (tx, ty) => {
              if (tx === bx && ty === by) return false; // mask only the approved endpoint.
              const cell = at(tx, ty);
              return !cell || isSolidObj(cell.obj);
            })) return deny('workbench-out-of-reach');
        return own.craftOwn();
      },
    }) });
  }));
}

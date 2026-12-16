/** Explicit in-process product journey, distinct from the local Dawn–Creek
 * transport rehearsal and existing start-up. One installer, one true body. */
import { issueDawnStarterJourney } from '../../../shared/types/dawn_starter_journey_seat.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import {
  dawnStarterBrewOf, dawnStarterEconomyVisualOf, dawnStarterWorkbenchOf, type DawnStarterEconomyOptions,
} from './r2_dawn_starter_foraging.ts';
import { installDawnStarterEconomyWithPickup } from './r2_dawn_starter_pickup_port.ts';

const MODE = 'in-process-r2-dawn-starter-journey@1';

/** Only the trusted host receives the roster and true close functions. It
 * passes one single reference, not an actor, inventory or world handle. */
export function installDawnStarterJourneySeats(mode: typeof MODE, options: DawnStarterEconomyOptions, db: SqlConnection) {
  if (mode !== MODE) throw new Error('Explicit local Dawn starter journey required');
  const game = installDawnStarterEconomyWithPickup(options, db);
  return Object.freeze(game.seats.map(({ actorId, port, pickup }) => {
    const visual = dawnStarterEconomyVisualOf(port);
    const workbench = dawnStarterWorkbenchOf(port), brew = dawnStarterBrewOf(port);
    if (!visual || !workbench || !brew) throw new Error('An original Dawn economy body is required');
    const grant = issueDawnStarterJourney(Object.freeze({
      visual, pickup, workbench, brew,
      move(dx: number, dy: number) {
        const outcome = port.move(dx, dy);
        if (outcome.status !== 'denied') return outcome.status;
        return outcome.reason === 'seat-closed' ? 'closed' : 'denied';
      },
    }));
    return Object.freeze({
      actorId,
      journey: grant.ref,
      close() { grant.retire(); return port.close(); },
    });
  }));
}

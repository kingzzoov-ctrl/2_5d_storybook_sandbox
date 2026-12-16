/** Explicit in-process product journey, distinct from the local Dawn–Creek
 * transport rehearsal and existing start-up. One installer, one true body. */
import { issueDawnStarterJourney } from '../../../shared/types/dawn_starter_journey_seat.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import {
  dawnStarterBrewOf, dawnStarterEconomyVisualOf, dawnStarterTrainingOf, dawnStarterWorkbenchOf, type DawnStarterEconomyOptions,
} from './r2_dawn_starter_foraging.ts';
import { installDawnStarterEconomyWithPickup } from './r2_dawn_starter_pickup_port.ts';

const MODE = 'in-process-r2-dawn-starter-journey@1';
const TRAINING = 'in-process-r2-dawn-starter-training@1';
type Game = ReturnType<typeof installDawnStarterEconomyWithPickup>;

/** Only the trusted host receives the roster and true close functions. It
 * passes one single reference, not an actor, inventory or world handle. */
export function installDawnStarterJourneySeats(mode: typeof MODE, options: DawnStarterEconomyOptions, db: SqlConnection) {
  if (mode !== MODE) throw new Error('Explicit local Dawn starter journey required');
  return journeySeats(installDawnStarterEconomyWithPickup(options, db));
}

/** Only this opted-in trusted host receives native frame advancement. It
 * ticks the whole captive fixture, never a client lease, timer, or wall clock. */
export function installDawnStarterTrainingSeats(mode: typeof TRAINING, options: DawnStarterEconomyOptions, db: SqlConnection) {
  if (mode !== TRAINING) throw new Error('Explicit local Dawn starter training required');
  const game = installDawnStarterEconomyWithPickup(options, db);
  let openSeats = game.seats.length;
  const seats = journeySeats(game, () => { openSeats--; });
  return Object.freeze({
    seats,
    advanceFrames(frames: number, ...extra: never[]) {
      if (openSeats === 0) return Object.freeze({ status: 'denied' as const, reason: 'fixture-closed' as const });
      if (extra.length) return Object.freeze({ status: 'denied' as const, reason: 'invalid-fixture-frames' as const });
      return game.advanceOwnFixture(frames);
    },
  });
}

function journeySeats(game: Game, onTrainingSeatClosed?: () => void) {
  return Object.freeze(game.seats.map(({ actorId, port, pickup }) => {
    const visual = dawnStarterEconomyVisualOf(port);
    const workbench = dawnStarterWorkbenchOf(port), brew = dawnStarterBrewOf(port);
    const training = onTrainingSeatClosed ? dawnStarterTrainingOf(port) : null;
    if (!visual || !workbench || !brew || (onTrainingSeatClosed && !training)) {
      throw new Error('An original Dawn economy body is required');
    }
    const grant = issueDawnStarterJourney(Object.freeze({
      visual, pickup, workbench, brew,
      ...(training ? { training } : {}),
      move(dx: number, dy: number) {
        const outcome = port.move(dx, dy);
        if (outcome.status !== 'denied') return outcome.status;
        return outcome.reason === 'seat-closed' ? 'closed' : 'denied';
      },
    }));
    return Object.freeze({
      actorId,
      journey: grant.ref,
      close() {
        grant.retire();
        const closed = port.close();
        if (closed) onTrainingSeatClosed?.();
        return closed;
      },
    });
  }));
}

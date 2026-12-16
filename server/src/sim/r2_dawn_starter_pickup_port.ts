/** Optional, in-process pickup controls on the already authorized Dawn economy
 * body. Only the original port can establish reach, presence and ownership. */
import type { SqlConnection } from '../db/driver.sqlite.ts';
import type { DawnStarterSource } from '../world/chapters/dawn_starter_foraging_scene.ts';
import { installDawnStarterEconomy, type DawnStarterEconomyOptions } from './r2_dawn_starter_foraging.ts';

type Game = ReturnType<typeof installDawnStarterEconomy>;
type EconomyPort = Game['seats'][number]['port'];
type PickupState = 'no-nearby' | 'already-picked' | 'downed' | 'closed' | 'unavailable';
type Choice = Readonly<{ kind: 'branch' | 'pebble'; ticket: object }>;
type PickupView = Readonly<{ state: PickupState } | { state: 'ready'; choices: readonly Choice[] }>;
type PickupResult = 'picked' | 'expired' | 'not-available' | 'unconfirmed';
const view = (state: PickupState): PickupView => Object.freeze({ state });

function bindPickup(port: EconomyPort) {
  // Only reference-identical tickets from this seat's current read can refer
  // to a source. No raw site, actor, inventory, recipe, or position is copied
  // into the public view, and neither a Three object nor a UI label can act.
  let offered = new Map<object, DawnStarterSource>();
  return Object.freeze({
    read(...extra: never[]): PickupView {
      offered.clear();
      if (extra.length) return view('unavailable');
      try {
        const actual = port.view();
        if (actual.status !== 'view') return view(actual.reason === 'seat-closed' ? 'closed' : 'unavailable');
        if (actual.health.downed) return view('downed');
        const choices: Choice[] = [];
        for (const site of actual.near) {
          if (!site.available) continue;
          const ticket = Object.freeze({});
          offered.set(ticket, site.site);
          choices.push(Object.freeze({ kind: site.kind === 'loose-windfall' ? 'branch' : 'pebble', ticket }));
        }
        return choices.length
          ? Object.freeze({ state: 'ready', choices: Object.freeze(choices) })
          : view(actual.near.length ? 'already-picked' : 'no-nearby');
      } catch {
        offered.clear();
        return view('unavailable');
      }
    },
    activate(ticket: unknown, ...extra: never[]): PickupResult {
      if (extra.length || ticket === null || typeof ticket !== 'object') return 'expired';
      const site = offered.get(ticket);
      if (!site) return 'expired';
      offered.clear(); // Retire all buttons from this read before reaching the engine.
      try {
        const result = port.gatherOwn(site); // Authoritatively rechecks the current body and tile.
        if (result.status === 'gathered') return 'picked';
        return result.status === 'denied' && result.reason === 'ledger-unavailable'
          ? 'unconfirmed' : 'not-available';
      } catch {
        return 'unconfirmed';
      }
    },
  });
}

/** Trusted in-process installer only. One real WorldSim/ledger, one pickup
 * capability per original seat. The host may mount that seat's #808 view
 * from its original port independently; only pickup is passed to the UI. */
export function installDawnStarterEconomyWithPickup(options: DawnStarterEconomyOptions, db: SqlConnection) {
  const economy = installDawnStarterEconomy(options, db);
  const seats = economy.seats.map(seat => Object.freeze({ ...seat, pickup: bindPickup(seat.port) }));
  return Object.freeze({ ...economy, seats: Object.freeze(seats) });
}

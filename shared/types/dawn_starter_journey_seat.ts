/** Reference identity in a single trusted local fixture, never a serializable
 * credential, actor selector, or a substitute for a real browser grant. */
const PROFILE = 'r2-dawn-starter-journey-seat@1';
export type DawnStarterJourneyRef = Readonly<{ profile: typeof PROFILE }>;

type PickupChoice = Readonly<{ kind: 'branch' | 'pebble'; ticket: object }>;
type PickupView = Readonly<
  { state: 'no-nearby' | 'already-picked' | 'downed' | 'closed' | 'unavailable' }
  | { state: 'ready'; choices: readonly PickupChoice[] }
>;
type PickupResult = 'picked' | 'expired' | 'not-available' | 'unconfirmed';
type Material = Readonly<{ wood: number; stone: number }>;
type WorkbenchView = Readonly<
  { state: 'out-of-reach' | 'downed' | 'closed' | 'unavailable' | 'made' }
  | { state: 'missing-materials'; missing: Material }
  | { state: 'ready'; cost: Material; ticket: object }
>;
type WorkbenchResult = 'made' | 'already-made' | 'expired' | 'not-available' | 'unconfirmed';
type BrewView = Readonly<
  { state: 'downed' | 'out-of-reach' | 'full' | 'closed' | 'unavailable' }
  | { state: 'missing-ingredients'; missingJam: boolean; missingBottle: boolean }
  | { state: 'ready'; ticket: object }
>;
type BrewResult = 'brewed' | 'expired' | 'not-available' | 'unconfirmed';
type MoveReceipt = 'moved' | 'blocked' | 'denied' | 'closed';

export type DawnTrainingAction = 'join' | 'leave' | 'practice' | 'drink';
export type DawnTrainingReadiness = Readonly<{
  practice: 'downed' | 'out-of-reach' | 'invite' | 'protected' | 'ready';
  drink: Readonly<{ state: 'downed' | 'no-dose' | 'full' | 'ready' } | { state: 'cooldown'; frames: number }>;
  health: Readonly<{ hp: number; maxHp: number }>;
}>;
type TrainingChoice = Readonly<{ action: DawnTrainingAction; ticket: object }>;
export type DawnTrainingView = Readonly<
  { state: 'closed' | 'unavailable' }
  | ({ state: 'present'; choices: readonly TrainingChoice[] } & DawnTrainingReadiness)
>;
export type DawnTrainingResult = 'joined' | 'left' | 'hit' | 'drank' | 'expired' | 'not-available' | 'unconfirmed';
export interface DawnStarterTrainingPort {
  read(): DawnTrainingView;
  activate(ticket: object): DawnTrainingResult;
}

interface JourneyBinding {
  readonly visual: Readonly<{ map: unknown; read(): unknown }>;
  readonly pickup: Readonly<{ read(): PickupView; activate(ticket: object): PickupResult }>;
  readonly workbench: Readonly<{ read(): WorkbenchView; activate(ticket: object): WorkbenchResult }>;
  readonly brew: Readonly<{ read(): BrewView; activate(ticket: object): BrewResult }>;
  readonly training?: DawnStarterTrainingPort;
  move(dx: number, dy: number): MoveReceipt;
}

type Entry = { readonly ports: JourneyBinding; owner: object | null };
const issued = new WeakMap<object, Entry>();
const closed: Readonly<{ state: 'closed' }> = Object.freeze({ state: 'closed' });
const noFrame = Object.freeze({ status: 'unavailable' });

/** Called by the trusted installer with one original economy seat already
 * assembled. Registration creates no movement or crafting rights by itself. */
export function issueDawnStarterJourney(binding: JourneyBinding) {
  const ref: DawnStarterJourneyRef = Object.freeze({ profile: PROFILE });
  const entry: Entry = { ports: binding, owner: null };
  issued.set(ref, entry);
  return Object.freeze({
    ref,
    retire() {
      entry.owner = null;
      issued.delete(ref);
    },
  });
}

/** Re-issue training offers for this exact lease. A new owner cannot use
 * the old owner's ticket, even before the new owner reads its first view. */
function leaseTraining(port: DawnStarterTrainingPort, current: () => boolean): DawnStarterTrainingPort {
  const offers = new Map<object, object>();
  return Object.freeze({
    read(...extra: never[]): DawnTrainingView {
      offers.clear();
      if (!current()) return closed;
      if (extra.length) return Object.freeze({ state: 'unavailable' });
      const view = port.read();
      if (view.state !== 'present') return view;
      const choices = view.choices.map(({ action, ticket }) => {
        const ownTicket = Object.freeze({});
        offers.set(ownTicket, ticket);
        return Object.freeze({ action, ticket: ownTicket });
      });
      return Object.freeze({ ...view, choices: Object.freeze(choices) });
    },
    activate(ticket: object, ...extra: never[]): DawnTrainingResult {
      if (extra.length || !current()) return 'expired';
      const nativeTicket = offers.get(ticket);
      if (!nativeTicket) return 'expired';
      offers.clear();
      return port.activate(nativeTicket);
    },
  });
}

/** A single activated scene per reference. A retired/detached lease cannot
 * act after another mount; releasing the scene never closes the true seat. */
export function claimDawnStarterJourney(ref: unknown) {
  if (ref === null || typeof ref !== 'object') return null;
  const entry = issued.get(ref);
  if (!entry || entry.owner !== null) return null;
  const lease = Object.freeze({});
  entry.owner = lease;
  const { ports } = entry;
  const current = () => entry.owner === lease;
  const training = ports.training ? leaseTraining(ports.training, current) : undefined;
  return Object.freeze({
    current,
    visual: Object.freeze({ map: ports.visual.map, read: () => current() ? ports.visual.read() : noFrame }),
    pickup: Object.freeze({
      read: () => current() ? ports.pickup.read() : closed,
      activate: (ticket: object): PickupResult => current() ? ports.pickup.activate(ticket) : 'expired',
    }),
    workbench: Object.freeze({
      read: () => current() ? ports.workbench.read() : closed,
      activate: (ticket: object): WorkbenchResult => current() ? ports.workbench.activate(ticket) : 'expired',
    }),
    brew: Object.freeze({
      read: () => current() ? ports.brew.read() : closed,
      activate: (ticket: object): BrewResult => current() ? ports.brew.activate(ticket) : 'expired',
    }),
    ...(training ? { training } : {}),
    move(dx: number, dy: number): MoveReceipt { return current() ? ports.move(dx, dy) : 'closed'; },
    release() { if (current()) entry.owner = null; },
  });
}

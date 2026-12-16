import { installDawnCreekJournalLocalSessions, installDawnCreekLocalSessions } from './r2_dawn_creek_local_session.ts';
import type { DawnCreekJournalPassageOptions, DawnCreekPassageOptions } from './r2_dawn_creek_passage.ts';
import type { R2CreekBayCourierBacking } from './r2_creek_bay_courier.ts';

const PROFILE = 'in-process-r2-dawn-creek-room-binding@1';
const JOURNAL_PROFILE = 'in-process-r2-dawn-creek-journal-room-binding@1';
type Area = 'dawn-town' | 'creek-bay';
export interface DawnCreekRoomBindingOptions {
  readonly profile: typeof PROFILE;
  readonly rooms: Readonly<Record<Area, string>>;
  readonly passage: DawnCreekPassageOptions;
}
export interface DawnCreekJournalRoomBindingOptions {
  readonly profile: typeof JOURNAL_PROFILE;
  readonly rooms: Readonly<Record<Area, string>>;
  readonly journal: DawnCreekJournalPassageOptions;
}
type Grant = ReturnType<typeof installDawnCreekLocalSessions>[number];
type Session = Extract<ReturnType<Grant['open']>, { status: 'connected' }>['session'];
const ticketTag = Symbol('r2-room-ticket');
export interface DawnCreekRoomTicket { readonly [ticketTag]: true }
const deny = <R extends string>(reason: R) => Object.freeze({ status: 'denied' as const, reason });
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);

/** Trusted host installer. The actor table and host closures never go to
 * clients. Explicitly in-process: no account authentication, listener,
 * persistent reconnect or serializable credential. */
export function installDawnCreekRoomBindings(o: DawnCreekRoomBindingOptions, connection: R2CreekBayCourierBacking['connection']) {
  const rooms = validateRooms(o, PROFILE, 'passage');
  const {worldSaveId, saveEpoch} = o.passage;
  const grants = installDawnCreekLocalSessions('in-process-dawn-creek-controls@1', o.passage, connection);
  return bindRoomGrants(PROFILE, rooms, worldSaveId, saveEpoch, grants);
}

/** The installer alone supplies journal backing and receives operator ports.
 * The per-visit capabilities below never expose either. */
export function installDawnCreekJournalRoomBindings(o: DawnCreekJournalRoomBindingOptions,
  memory: Parameters<typeof installDawnCreekJournalLocalSessions>[2],
  archive: Parameters<typeof installDawnCreekJournalLocalSessions>[3],
  installOperators: Parameters<typeof installDawnCreekJournalLocalSessions>[4],
) {
  const rooms = validateRooms(o, JOURNAL_PROFILE, 'journal');
  const {worldSaveId, saveEpoch} = o.journal.passage;
  const grants = installDawnCreekJournalLocalSessions('in-process-dawn-creek-journal-controls@1',
    o.journal, memory, archive, installOperators);
  return bindRoomGrants(JOURNAL_PROFILE, rooms, worldSaveId, saveEpoch, grants);
}

function validateRooms(o: DawnCreekRoomBindingOptions | DawnCreekJournalRoomBindingOptions,
  profile: typeof PROFILE | typeof JOURNAL_PROFILE, member: 'passage' | 'journal',
) {
  if (!o || typeof o !== 'object' || Reflect.ownKeys(o).length !== 3 ||
      !['profile','rooms',member].every(k => Object.hasOwn(o,k)) || o.profile !== profile ||
      !o.rooms || typeof o.rooms !== 'object' || Reflect.ownKeys(o.rooms).length !== 2 ||
      !Object.hasOwn(o.rooms,'dawn-town') || !Object.hasOwn(o.rooms,'creek-bay')) throw new Error('Explicit R2 room profile required');
  const town = o.rooms['dawn-town'], creek = o.rooms['creek-bay'];
  if (!id(town) || !id(creek) || town === creek) throw new Error('Distinct R2 room bindings required');
  return Object.freeze({'dawn-town':town,'creek-bay':creek});
}

function bindRoomGrants<P extends typeof PROFILE | typeof JOURNAL_PROFILE>(profile:P,
  rooms:Readonly<Record<Area,string>>, worldSaveId:string, saveEpoch:string, grants:readonly Grant[],
) {
  const roomOf = (area: Area) => rooms[area];
  function bind(grant: Grant) {
    let session: Session | null = null;
    let next: { ticket: DawnCreekRoomTicket; visit: number; area: Area } | null = null;
    let claimedVisit: number | null = null;
    let retired = false;
    function revoke() {
      if (retired) return;
      retired = true;
      next = null;
      session?.close();
      session = null;
    }
    return Object.freeze({
      actorId: grant.actorId,
      issue() {
        if (retired) return deny('retired');
        if (session === null) {
          const result = grant.open();
          if (result.status !== 'connected') return deny('unavailable');
          session = result.session;
        }
        const frame = session.read();
        if (frame.status !== 'live') return deny('unavailable');
        if (claimedVisit === frame.visit) return deny('visit-already-bound');
        if (next !== null && next.visit === frame.visit && next.area === frame.area) return deny('ticket-already-issued');
        next = { ticket: Object.freeze({ [ticketTag]: true as const }), visit: frame.visit, area: frame.area };
        return Object.freeze({ status: 'issued' as const, ticket: next.ticket });
      },
      redeem(ticket: unknown) {
        if (retired || next === null || next.ticket !== ticket || session === null) return deny('not-redeemable');
        const { visit, area } = next;
        const ownedSession = session;
        const frame = ownedSession.read();
        if (frame.status !== 'live' || frame.visit !== visit || frame.area !== area || claimedVisit === visit) {
          next = null;
          return deny('not-redeemable');
        }
        next = null;
        claimedVisit = visit;
        const scope = Object.freeze({ profile, worldSaveId, saveEpoch, area, roomId: roomOf(area), visit });
        // Every use rechecks the actual frame. A successful cross returns its
        // ack once; the old room port then loses all operations incl. close.
        function current() {
          if (retired || session !== ownedSession || claimedVisit !== visit) return null;
          const now = ownedSession.read();
          return now.status === 'live' && now.visit === visit && now.area === area ? now : null;
        }
        const port = Object.freeze({
          read: () => current() ?? deny('closed'),
          send(command: unknown) { return current() === null ? deny('closed') : ownedSession.send(command); },
          close() { if (current() !== null) revoke(); },
        });
        return Object.freeze({ status: 'bound' as const, scope, port });
      },
      revoke,
    });
  }
  return Object.freeze(grants.map(bind));
}

import { installDawnCreekJournalRoomBindings, installDawnCreekRoomBindings, type DawnCreekJournalRoomBindingOptions, type DawnCreekRoomBindingOptions } from './r2_dawn_creek_room_binding.ts';
import type { R2CreekBayCourierBacking } from './r2_creek_bay_courier.ts';

const MODE = 'in-process-r2-dawn-creek-browser-host@1';
const JOURNAL_MODE = 'in-process-r2-dawn-creek-journal-browser-host@1';
const closed = Object.freeze({ status: 'denied' as const, reason: 'closed' as const });
const used = Object.freeze({ status: 'denied' as const, reason: 'grant-used' as const });
type Binding = ReturnType<typeof installDawnCreekRoomBindings>[number] | ReturnType<typeof installDawnCreekJournalRoomBindings>[number];
type Lease = Extract<ReturnType<Binding['redeem']>, { status: 'bound' }>;
type Frame = Extract<ReturnType<Lease['port']['read']>, { status: 'live' }>;
type Area = Frame['area'];

/**
 * Trusted installer only, for a same-process #763 host. The view's narrow
 * port persists across actual visits; individual #769 leases do not. No
 * serialization, discovery, transport, browser authentication or restores.
 */
export function installDawnCreekBrowserHosts(
  mode: typeof MODE, options: DawnCreekRoomBindingOptions, scopedMemory: R2CreekBayCourierBacking['connection'],
) {
  if (mode !== MODE) throw new Error('Explicit R2 captive browser host required');
  const members = installDawnCreekRoomBindings(options, scopedMemory);
  const { profile, passage: { worldSaveId, saveEpoch } } = options;
  return installStableHosts(members, profile, worldSaveId, saveEpoch, Object.freeze({ ...options.rooms }));
}

/** Opt-in captive journal host. Only the installer sees either SQLite store
 * and the separate operator callback; the stable port is pose/status only. */
export function installDawnCreekJournalBrowserHosts(
  mode: typeof JOURNAL_MODE, options: DawnCreekJournalRoomBindingOptions,
  memory: Parameters<typeof installDawnCreekJournalRoomBindings>[1],
  archive: Parameters<typeof installDawnCreekJournalRoomBindings>[2],
  installOperators: Parameters<typeof installDawnCreekJournalRoomBindings>[3],
) {
  if (mode !== JOURNAL_MODE) throw new Error('Explicit R2 captive journal browser host required');
  const { profile, journal: { passage: { worldSaveId, saveEpoch } } } = options;
  const rooms = Object.freeze({ ...options.rooms });
  const members = installDawnCreekJournalRoomBindings(options, memory, archive, installOperators);
  return installStableHosts(members, profile, worldSaveId, saveEpoch, rooms);
}

function installStableHosts(members: readonly Binding[], profile: Lease['scope']['profile'],
  worldSaveId: string, saveEpoch: string, rooms: Readonly<Record<Area, string>>,
) {
  function bind(member: Binding) {
    let opened = false, retired = false;
    let active: Lease | null = null;

    function revoke() {
      if (retired) return;
      retired = true;
      active = null;
      member.revoke();
    }
    function failed() {
      revoke();
      return closed;
    }
    function obtain(area: Area, visit: number, ack: number, expected?: Frame['position']) {
      const draft = member.issue();
      if (draft.status !== 'issued') return null;
      const bound = member.redeem(draft.ticket);
      if (bound.status !== 'bound') return null;
      const s = bound.scope;
      if (s.profile !== profile || s.worldSaveId !== worldSaveId || s.saveEpoch !== saveEpoch ||
          s.area !== area || s.roomId !== rooms[area] || s.visit !== visit) return null;
      const f = bound.port.read();
      if (f.status !== 'live' || f.area !== area || f.visit !== visit || f.ack !== ack || f.pending ||
          f.position === null || (expected && (f.position.x !== expected.x ||
          f.position.y !== expected.y || f.position.z !== expected.z))) return null;
      return bound;
    }
    const port = Object.freeze({
      read() {
        if (!active) return closed;
        const frame = active.port.read();
        return frame.status === 'live' ? frame : failed();
      },
      send(command: unknown) {
        const old = active;
        if (!old) return closed;
        const previous = old.port.read();
        if (previous.status !== 'live') return failed();
        const answer = old.port.send(command);
        if (answer.status === 'denied') return answer.reason === 'closed' ? failed() : answer;
        const next = answer.frame;
        if (next.status !== 'live' || next.ack !== answer.seq) return failed();
        if (answer.result.status !== 'crossed' || answer.replayed) {
          // #754 owns exact last-command replay even when that command was a
          // previous cross. A replay must not renew the current lease again.
          return next.visit === previous.visit && next.area === previous.area ? answer : failed();
        }
        const destination: Area = previous.area === 'dawn-town' ? 'creek-bay' : 'dawn-town';
        if (answer.seq !== previous.ack + 1 || next.visit !== previous.visit + 1 ||
            next.area !== destination || next.pending || !next.position) return failed();

        // The real crossing has already revoked old.port. Never close it,
        // claim back the old lease or guess a successor from client input.
        const successor = obtain(destination, next.visit, next.ack, next.position);
        if (successor === null) return failed();
        active = successor;
        return answer;
      },
      close: revoke,
    });
    return Object.freeze({ actorId: member.actorId, open() {
      if (retired) return closed;
      if (opened) return used;
      opened = true;
      active = obtain('dawn-town', 0, 0);
      return active === null ? failed() : Object.freeze({ status: 'connected' as const, port });
    }, revoke });
  }
  return Object.freeze(members.map(bind));
}

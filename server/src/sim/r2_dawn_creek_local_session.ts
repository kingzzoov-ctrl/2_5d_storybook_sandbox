import { types } from 'node:util';
import { createDawnCreekPassage, type DawnCreekPassageOptions } from './r2_dawn_creek_passage.ts';
import type { R2CreekBayCourierBacking } from './r2_creek_bay_courier.ts';

const MODE = 'in-process-dawn-creek-controls@1';
const ACTIONS = [
  'bucket', 'choose-workshop', 'choose-postal', 'take-shift', 'set-stop', 'press',
  'finish-shift', 'return-shift', 'lamp', 'sign', 'accept-courier', 'collect', 'check', 'receive',
  'cancel-trip', 'prepare-crossing', 'cross', 'cancel-crossing',
] as const;
type Action = typeof ACTIONS[number];
type Command = Readonly<{ seq: number; visit: number }> &
  (Readonly<{ op: 'move'; x: number; y: number }> | Readonly<{ op: Action }>);
const denial = <R extends string>(reason: R) => Object.freeze({ status: 'denied' as const, reason });
const bodyStatus = (status: string) => ({ status });
const coord = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1;
const nat = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function commandOf(input: unknown): Command | null {
  // Even apparently passive reflection can call arbitrary Proxy traps. Do
  // not let parsing execute caller code inside the connection's sequence gate.
  if (typeof input !== 'object' || input === null || types.isProxy(input) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input))) return null;
  const keys = Reflect.ownKeys(input);
  function value(key: string): unknown {
    const d = Object.getOwnPropertyDescriptor(input, key);
    return d && Object.hasOwn(d, 'value') ? d.value : undefined;
  }
  const seq = value('seq'), visit = value('visit'), op = value('op');
  if (!nat(seq) || seq === 0 || !nat(visit)) return null;
  if (op === 'move') {
    const x = value('x'), y = value('y');
    if (keys.length !== 5 || !coord(x) || !coord(y)) return null;
    return { seq, visit, op, x, y };
  }
  return keys.length === 3 && typeof op === 'string' && (ACTIONS as readonly string[]).includes(op)
    ? { seq, visit, op: op as Action } : null;
}

/** No global registry. The trusted installer privately gives each already
 * authorized in-process caller exactly one bound open() capability. The
 * capability cannot be serialized or reconstructed from an actor string.
 * This is not account authentication or a network protocol.
 */
export function installDawnCreekLocalSessions(
  mode: typeof MODE, options: DawnCreekPassageOptions, connection: R2CreekBayCourierBacking['connection'],
) {
  if (mode !== MODE) throw new Error('Explicit Dawn/Creek controls installer required');
  const actors = createDawnCreekPassage(options, connection);
  type Port = ReturnType<typeof actors[number]['current']>;
  type Ticket = Extract<ReturnType<Port['prepare']>, { status: 'ready' }>;
  function bind(member: typeof actors[number]) {
    let opened = false;
    return Object.freeze({ actorId: member.actorId, open() {
      if (opened) return denial('grant-used');
      opened = true;
      let closed = false, visit = 0, ack = 0;
      let ticket: Ticket | null = null;
      type Position = Readonly<{ x: number; y: number; z: number }>;
      type Result = Readonly<{ status: string; reason?: string }>;
      let position: Position | null = null;
      let last: { key: string; result: Result } | null = null;

      function snapshot() {
        if (closed) return denial('closed');
        const port = member.current();
        // During a pending crossing #750 pauses both views and input. Keep the
        // last authoritative location, not a speculative destination position.
        const v = port.view();
        if (v.status === 'view' && v.position) position = Object.freeze({ ...v.position });
        return Object.freeze({ status: 'live' as const, visit, ack, area: port.area, position, pending: ticket !== null });
      }
      function run(cmd: Command): Result {
        const port = member.current();
        if (cmd.op === 'prepare-crossing') {
          if (ticket) return bodyStatus('ready');
          snapshot();
          const r = port.prepare();
          if (r.status === 'denied') return r;
          ticket = r;
          return bodyStatus('ready');
        }
        if (cmd.op === 'cancel-crossing' || cmd.op === 'cross') {
          if (!ticket) return denial('no-pending-crossing');
          const r = cmd.op === 'cross' ? ticket.cross() : ticket.cancel();
          if (r.status === 'crossed') visit++;
          if (r.status === 'crossed' || r.status === 'cancelled') ticket = null;
          return r.status === 'denied' ? r : bodyStatus(r.status);
        }
        if (ticket) return denial('passage-pending');
        if (cmd.op === 'move') {
          const len = Math.hypot(cmd.x, cmd.y);
          if (len === 0) return bodyStatus('idle');
          let s = 0.25 / Math.max(1, len);
          // Do not round a full diagonal above either underlying port's limit.
          if (Math.hypot(cmd.x * s, cmd.y * s) > 0.25) s *= 0.9999999999999998;
          const r = port.move(cmd.x * s, cmd.y * s);
          return r.status === 'denied' ? r : bodyStatus(r.status);
        }
        if (port.area === 'dawn-town') switch (cmd.op) {
          case 'bucket': return port.readBucket();
          case 'choose-workshop': return port.chooseShift('workshop');
          case 'choose-postal': return port.chooseShift('postal');
          case 'take-shift': return port.takeShift();
          case 'set-stop': return port.operateLever('set-stop');
          case 'press': return port.operateLever('press');
          case 'finish-shift': return port.finishShift();
          case 'return-shift': return port.returnShift();
          case 'lamp': return port.verifyLamp();
          case 'sign': return port.sign();
          default: return denial('wrong-area');
        }
        switch (cmd.op) {
          case 'accept-courier': return port.acceptCourier();
          case 'collect': return port.collect();
          case 'check': return port.check();
          case 'receive': return port.receive();
          case 'cancel-trip': return port.cancelTrip();
          default: return denial('wrong-area');
        }
      }
      function send(input: unknown) {
        if (closed) return denial('closed');
        const cmd = commandOf(input);
        if (!cmd) return denial('invalid-command');
        const key = JSON.stringify(cmd);
        // Exact retransmission of only the last processed command. Replaying a
        // successful cross does not cross again; its original visit is in key.
        if (cmd.seq === ack) {
          if (!last || last.key !== key) return denial('sequence-conflict');
          return Object.freeze({ status: 'ack' as const, seq: ack, replayed: true, result: last.result, frame: snapshot() });
        }
        if (cmd.seq !== ack + 1) return denial('out-of-sequence');
        if (cmd.visit !== visit) return denial('stale-visit');
        const out = run(cmd);
        // Drop underlying scope, actor id, scene/seat/ticket, route rows and
        // SQLite receipt payload (the reported success is from #750/742).
        const result: Result = Object.freeze(out.reason === undefined
          ? { status: out.status } : { status: out.status, reason: out.reason });
        ack = cmd.seq;
        last = { key, result };
        return Object.freeze({ status: 'ack' as const, seq: ack, replayed: false, result, frame: snapshot() });
      }
      const session = Object.freeze({ read: snapshot, send, close() {
        if (closed) return;
        ticket?.cancel();
        ticket = null;
        closed = true;
        last = null;
      } });
      return Object.freeze({ status: 'connected' as const, session });
    } });
  }
  return Object.freeze(actors.map(bind));
}

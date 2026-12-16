import { types } from 'node:util';
import {
  createDawnCreekJournalPassage, createDawnCreekPassage,
  type DawnCreekJournalPassageOptions, type DawnCreekPassageOptions,
} from './r2_dawn_creek_passage.ts';
import type { R2CreekBayCourierBacking } from './r2_creek_bay_courier.ts';

const MODE = 'in-process-dawn-creek-controls@1';
const STORY_MODE = 'in-process-dawn-creek-journal-controls@1';
const ACTIONS = [
  'bucket', 'choose-workshop', 'choose-postal', 'take-shift', 'set-stop', 'press',
  'finish-shift', 'return-shift', 'lamp', 'sign', 'accept-courier', 'collect', 'check', 'receive',
  'cancel-trip', 'prepare-crossing', 'cross', 'cancel-crossing',
] as const;
const STORY_ACTIONS = ['record-courier-work', 'witness-minimum', 'report-courier-return'] as const;
type Action = typeof ACTIONS[number] | typeof STORY_ACTIONS[number];
type Command = Readonly<{ seq: number; visit: number }> &
  (Readonly<{ op: 'move'; x: number; y: number }> | Readonly<{ op: Action }>);
const denial = <R extends string>(reason: R) => Object.freeze({ status: 'denied' as const, reason });
const bodyStatus = (status: string) => ({ status });
const coord = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1;
const nat = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function commandOf(input: unknown, story: boolean): Command | null {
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
  return keys.length === 3 && typeof op === 'string' &&
      ((ACTIONS as readonly string[]).includes(op) || (story && (STORY_ACTIONS as readonly string[]).includes(op)))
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
  return bindLocalSessions(createDawnCreekPassage(options, connection), false);
}

type StoryOperators = Parameters<Parameters<typeof createDawnCreekJournalPassage>[3]>[0];
type StoryOperatorPort = StoryOperators[number]['port'];
const inactiveOperator = denial('operator-session-inactive');
type SessionOperator = Readonly<{ actorId: string; port: {
  readonly [K in keyof StoryOperatorPort]: (...extra: never[]) =>
    ReturnType<StoryOperatorPort[K]> | typeof inactiveOperator;
} }>;
type Member = ReturnType<typeof createDawnCreekPassage>[number] |
  ReturnType<typeof createDawnCreekJournalPassage>['seats'][number];

/** Explicit trusted local chapter assembly, not network authentication.
 * Ordinary grants only control their own positioned seat. Live water
 * operation is never a command or a grant field; its separate trusted
 * callback holds the designated actor's native authority only while that
 * actor's own session is open. Neither path exposes the chapter archive.
 */
export function installDawnCreekJournalLocalSessions(
  mode: typeof STORY_MODE, options: DawnCreekJournalPassageOptions,
  memory: R2CreekBayCourierBacking['connection'], archive: R2CreekBayCourierBacking['connection'],
  installOperators: (operators: readonly SessionOperator[]) => void,
) {
  if (mode !== STORY_MODE || typeof installOperators !== 'function') {
    throw new Error('Explicit Dawn/Creek journal controls installer required');
  }
  const active = new Set<string>();
  const captured: { operators?: StoryOperators } = {};
  const game = createDawnCreekJournalPassage(options, memory, archive, operators => {
    captured.operators = operators;
  });
  if (!captured.operators) throw new Error('Missing trusted Dawn/Creek journal operators');
  const operators = Object.freeze(captured.operators.map(({ actorId, port }): SessionOperator => {
    const use = (action: keyof typeof port) => (...extra: never[]) =>
      active.has(actorId) ? port[action](...extra) : inactiveOperator;
    return Object.freeze({ actorId, port: Object.freeze({
      begin: use('begin'), step: use('step'), openTail: use('openTail'), installMinimum: use('installMinimum'),
    }) });
  }));
  const grants = bindLocalSessions(game.seats, true, (actorId, opened) => {
    if (opened) active.add(actorId);
    else active.delete(actorId);
  });
  installOperators(operators);
  return grants;
}

function bindLocalSessions(actors: readonly Member[], story: boolean, activation?: (actorId: string, opened: boolean) => void) {
  type Port = ReturnType<Member['current']>;
  type Ticket = Extract<ReturnType<Port['prepare']>, { status: 'ready' }>;
  function bind(member: Member) {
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
          case 'report-courier-return': return story && 'reportCourierReturn' in port &&
            typeof port.reportCourierReturn === 'function' ? port.reportCourierReturn() : denial('wrong-area');
          default: return denial('wrong-area');
        }
        switch (cmd.op) {
          case 'accept-courier': return port.acceptCourier();
          case 'collect': return port.collect();
          case 'check': return port.check();
          case 'receive': return port.receive();
          case 'cancel-trip': return port.cancelTrip();
          case 'record-courier-work': return story && 'recordWork' in port ? port.recordWork() : denial('wrong-area');
          case 'witness-minimum': return story && 'witness' in port ? port.witness() : denial('wrong-area');
          default: return denial('wrong-area');
        }
      }
      function send(input: unknown) {
        if (closed) return denial('closed');
        const cmd = commandOf(input, story);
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
        // SQLite receipt payload (the result is from the actual current seat).
        const result: Result = Object.freeze(out.reason === undefined
          ? { status: out.status } : { status: out.status, reason: out.reason });
        ack = cmd.seq;
        last = { key, result };
        return Object.freeze({ status: 'ack' as const, seq: ack, replayed: false, result, frame: snapshot() });
      }
      const session = Object.freeze({ read: snapshot, send, close() {
        if (closed) return;
        activation?.(member.actorId, false);
        ticket?.cancel();
        ticket = null;
        closed = true;
        last = null;
      } });
      activation?.(member.actorId, true);
      return Object.freeze({ status: 'connected' as const, session });
    } });
  }
  return Object.freeze(actors.map(bind));
}

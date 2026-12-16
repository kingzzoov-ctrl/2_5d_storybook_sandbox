import { attachKeyboard, InputSource, type KeyboardEventTarget } from './input.ts';
import { AnalogStick, mergeCmd, STICK_RADIUS_PX } from './joystick.ts';

export type DawnCreekControlAction =
  | 'bucket' | 'choose-workshop' | 'choose-postal' | 'take-shift' | 'set-stop' | 'press'
  | 'finish-shift' | 'return-shift' | 'lamp' | 'sign' | 'accept-courier' | 'collect' | 'check'
  | 'receive' | 'cancel-trip' | 'prepare-crossing' | 'cross' | 'cancel-crossing';
type Denied = Readonly<{ status: 'denied'; reason: string }>;
export type DawnCreekControlFrame = Readonly<{
  status: 'live'; ack: number; visit: number; area: 'dawn-town' | 'creek-bay'; pending: boolean;
  position: Readonly<{ x: number; y: number; z: number }> | null;
}>;
type Frame = DawnCreekControlFrame | Denied;
type Reply = Readonly<{
  status: 'ack'; seq: number; replayed: boolean;
  result: Readonly<{ status: string; reason?: string }>; frame: Frame;
}> | Denied;
type ControlCommand = Readonly<{ seq: number; visit: number }> &
  (Readonly<{ op: 'move'; x: number; y: number }> | Readonly<{ op: DawnCreekControlAction }>);
export interface DawnCreekControlPort {
  read(): Frame;
  send(command: ControlCommand): Reply;
  close(): void;
}

/** Browser-buildable entry for an explicitly supplied local port. It does not
 * discover the host, construct an endpoint, mount UI, predict or open sockets.
 */
export function bindDawnCreekLocalControls(port: DawnCreekControlPort, keyboard: KeyboardEventTarget) {
  const keys = new InputSource();
  const stick = new AnalogStick({ maxRadius: STICK_RADIUS_PX });
  const detach = attachKeyboard(keyboard, keys);
  const clear = () => { keys.clear(); stick.end(); };
  keyboard.addEventListener('blur', clear);
  let frame = port.read();
  let stopped = false;
  const closed = Object.freeze({ status: 'denied' as const, reason: 'closed' });
  function apply(next: Frame) {
    if (next.status === 'denied' || frame.status !== 'live' || next.visit !== frame.visit) clear();
    frame = next;
  }
  function emit(action: { op: 'move'; x: number; y: number } | { op: DawnCreekControlAction }): Reply {
    if (stopped) return closed;
    if (frame.status !== 'live') return frame;
    const reply = port.send({ ...action, seq: frame.ack + 1, visit: frame.visit });
    apply(reply.status === 'ack' ? reply.frame : port.read());
    return reply;
  }
  return Object.freeze({
    view: () => frame,
    sample() {
      const { moveX: x, moveY: y } = mergeCmd(keys.nextCmd(), stick.vector());
      return emit({ op: 'move', x, y });
    },
    action: (op: DawnCreekControlAction) => emit({ op }),
    startStick(x: number, y: number) { if (!stopped) stick.begin(x, y); },
    moveStick(x: number, y: number) { if (!stopped) stick.moveTo(x, y); },
    endStick() { stick.end(); },
    dispose() {
      if (stopped) return;
      stopped = true;
      detach();
      keyboard.removeEventListener('blur', clear);
      clear();
      port.close();
      frame = closed;
    },
  });
}

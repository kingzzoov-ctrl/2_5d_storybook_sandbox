/** Opt-in thumb movement for an already bound local Dawn–Creek scene.
 * This owns only its elements, captured touch and listeners. The scene still
 * samples input through its existing authoritative step/ack loop.
 */
import { STICK_RADIUS_PX } from '../net/joystick.ts';
import type { bindDawnCreekLocalControls } from '../net/r2_dawn_creek_local_controls.ts';
import { knobOffset } from './joystick_ui.ts';

type Stick = Pick<ReturnType<typeof bindDawnCreekLocalControls>, 'startStick' | 'moveStick' | 'endStick'>;
type Hold = Readonly<{ id: number; x: number; y: number }>;
const mounted = new WeakSet<HTMLElement>();
const valid = (ev: PointerEvent) =>
  Number.isSafeInteger(ev.pointerId) && ev.pointerId >= 0 && Number.isFinite(ev.clientX) && Number.isFinite(ev.clientY);

export function mountDawnCreekTouchPad(host: HTMLElement, stick: Stick) {
  if (mounted.has(host)) throw new Error('Dawn–Creek touch pad already mounted in this host');
  const doc = host.ownerDocument;
  const section = doc.createElement('section');
  section.setAttribute('aria-label', '移动控制');
  const label = doc.createElement('p');
  const instructions = '拖动摇杆移动；键盘可用 WASD 或方向键。';
  label.textContent = instructions;
  const pad = doc.createElement('div');
  pad.setAttribute('aria-hidden', 'true'); // The instructions and keyboard alternative are readable.
  pad.style.cssText = 'position:relative;box-sizing:border-box;width:160px;height:160px;max-width:100%;'
    + 'border:2px solid currentColor;border-radius:50%;touch-action:none;user-select:none;';
  if (typeof pad.setPointerCapture !== 'function' || typeof pad.hasPointerCapture !== 'function' ||
      typeof pad.releasePointerCapture !== 'function') throw new Error('Pointer capture unavailable in this host');
  const knob = doc.createElement('span');
  knob.style.cssText = 'position:absolute;left:calc(50% - 12px);top:calc(50% - 12px);width:24px;height:24px;'
    + 'border-radius:50%;background:currentColor;pointer-events:none;';
  pad.append(knob);
  section.append(label, pad);

  const lifetime = new AbortController();
  const options = { signal: lifetime.signal };
  let held: Hold | null = null, disposed = false, enabled = true;
  function paint(dx: number, dy: number) {
    const p = knobOffset(dx, dy, STICK_RADIUS_PX);
    knob.style.transform = 'translate(' + p.x + 'px, ' + p.y + 'px)';
  }
  function hasCapture(id: number): boolean {
    try { return pad.hasPointerCapture(id); } catch { return false; }
  }
  function release(id: number) {
    try { if (hasCapture(id)) pad.releasePointerCapture(id); }
    catch { /* if the browser already retired this pointer, the stick is still cleared */ }
  }
  function cancel() {
    const prior = held;
    if (prior === null) return;
    held = null; // lostpointercapture can follow release; it cannot reenter as owner.
    try { stick.endStick(); }
    finally { paint(0, 0); release(prior.id); }
  }
  function claim(ev: PointerEvent) {
    if (disposed || !enabled || doc.hidden || held !== null || ev.button !== 0 ||
        (ev.pointerType !== 'touch' && ev.pointerType !== 'pen') || !valid(ev)) return;
    try {
      pad.setPointerCapture(ev.pointerId);
      if (!hasCapture(ev.pointerId)) return;
    } catch { release(ev.pointerId); return; }
    held = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
    try {
      stick.startStick(ev.clientX, ev.clientY); // landing itself is still zero movement.
      paint(0, 0);
    } catch (e) { cancel(); throw e; }
    if (ev.cancelable) ev.preventDefault();
    ev.stopPropagation();
  }
  function move(ev: PointerEvent) {
    const owner = held;
    if (owner === null || owner.id !== ev.pointerId) return;
    if (!valid(ev) || !hasCapture(ev.pointerId)) { cancel(); return; }
    try {
      stick.moveStick(ev.clientX, ev.clientY);
      if (held === owner) paint(ev.clientX - owner.x, ev.clientY - owner.y);
    } catch (e) { cancel(); throw e; }
    if (ev.cancelable) ev.preventDefault();
    ev.stopPropagation();
  }
  function finish(ev: PointerEvent) {
    if (held === null || held.id !== ev.pointerId) return;
    cancel();
    ev.stopPropagation();
  }
  function hide() { if (doc.hidden) cancel(); }
  function setEnabled(next: boolean) {
    if (disposed || next === enabled) return;
    enabled = next;
    if (!enabled) cancel();
    label.textContent = enabled ? instructions : '换区中，移动暂不可用。';
    pad.style.opacity = enabled ? '1' : '0.55';
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    try { lifetime.abort(); cancel(); }
    finally { section.remove(); mounted.delete(host); }
  }
  mounted.add(host);
  try {
    pad.addEventListener('pointerdown', claim, options);
    pad.addEventListener('pointermove', move, options);
    pad.addEventListener('pointerup', finish, options);
    pad.addEventListener('pointercancel', finish, options);
    pad.addEventListener('lostpointercapture', finish, options);
    doc.addEventListener('visibilitychange', hide, options);
    doc.defaultView?.addEventListener('blur', cancel, options);
    doc.defaultView?.addEventListener('pagehide', cancel, options);
    paint(0, 0);
    host.append(section);
    return Object.freeze({ cancel, setEnabled, dispose });
  } catch (e) { dispose(); throw e; }
}

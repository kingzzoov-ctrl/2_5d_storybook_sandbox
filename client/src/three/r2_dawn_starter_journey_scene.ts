/** One opt-in private local scene. The same capability provides every
 * input and view: neither a DOM node nor a Three object selects an actor. */
import { claimDawnStarterJourney } from '../../../shared/types/dawn_starter_journey_seat.ts';
import { InputSource } from '../net/input.ts';
import { AnalogStick, mergeCmd, STICK_RADIUS_PX } from '../net/joystick.ts';
import { mountDawnCreekTouchPad } from '../ui/r2_dawn_creek_touch_pad.ts';
import { mountR2DawnStarterPickupControls } from '../ui/r2_dawn_starter_pickup_controls.ts';
import { mountR2DawnStarterWorkbenchControls } from '../ui/r2_dawn_starter_workbench_controls.ts';
import { mountDawnStarterEconomySceneView } from './r2_dawn_starter_economy_scene_view.ts';
import type { R2DawnStarterPropArt } from './r2_dawn_starter_prop_art.ts';

const PROFILE = 'r2-dawn-starter-detached-journey@1';
const roots = new WeakSet<HTMLElement>();
const movementKeys = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowleft', 'arrowdown', 'arrowright']);
const unavailable: Readonly<{ state: 'unavailable' }> = Object.freeze({ state: 'unavailable' });
const safely = (work: () => unknown) => { try { work(); } catch { /* still unwind other owned handles */ } };

interface Options {
  readonly profile: typeof PROFILE;
  readonly host: HTMLElement;
  readonly seat: unknown;
  readonly three: unknown;
  readonly root: unknown;
  readonly art: R2DawnStarterPropArt;
}

export function mountDawnStarterJourney(options: Options) {
  const { profile, host, seat, three, root, art } = options;
  if (profile !== PROFILE || !art || !host.isConnected || roots.has(host))
    throw new Error('An explicit connected Dawn journey host and reviewed prop art are required');
  const doc = host.ownerDocument;
  const shell = doc.createElement('section'), heading = doc.createElement('h2'), warning = doc.createElement('p');
  const motion = doc.createElement('div'), pickupHost = doc.createElement('div'), workbenchHost = doc.createElement('div');
  shell.setAttribute('aria-label', '晨曦镇 · 做一把斧');
  shell.tabIndex = 0;  // Keyboard only while focus belongs to this journey.
  shell.style.maxInlineSize = '100%';
  heading.textContent = '晨曦镇：第一把斧';
  warning.setAttribute('role', 'status');
  warning.setAttribute('aria-live', 'polite');
  shell.append(heading, warning, motion, pickupHost, workbenchHost);
  const claimed = claimDawnStarterJourney(seat);
  if (!claimed) throw new Error('An available same-seat Dawn journey reference is required');
  const lease = claimed;
  roots.add(host);

  const life = new AbortController(), keys = new InputSource(), stick = new AnalogStick({ maxRadius: STICK_RADIUS_PX });
  let scene: ReturnType<typeof mountDawnStarterEconomySceneView> | undefined;
  let pickup: ReturnType<typeof mountR2DawnStarterPickupControls> | undefined;
  let workbench: ReturnType<typeof mountR2DawnStarterWorkbenchControls> | undefined;
  let touch: ReturnType<typeof mountDawnCreekTouchPad> | undefined;
  let disposed = false, visible = false;
  const attached = () => !disposed && host.isConnected && !doc.hidden
    && shell.parentNode === host && motion.parentNode === shell
    && pickupHost.parentNode === shell && workbenchHost.parentNode === shell;
  const active = () => visible && attached() && lease.current();

  function releaseInput() {
    keys.clear();
    stick.end();
    touch?.cancel();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    visible = false;
    lease.release();
    safely(() => life.abort());
    safely(releaseInput);
    safely(() => touch?.dispose());
    safely(() => workbench?.dispose());
    safely(() => pickup?.dispose());
    safely(() => scene?.dispose());
    safely(() => shell.remove());
    roots.delete(host);
  }

  function updateView() {
    visible = scene?.reconcile() === 'present';
    if (!visible) releaseInput();
    motion.hidden = !visible;
    const text = visible ? '' : '这份晨曦行程暂不可用。';
    if (warning.textContent !== text) warning.textContent = text;
  }
  function refresh() {
    if (disposed) return 'closed';
    updateView();
    pickup?.refresh();
    workbench?.refresh();
    return visible ? 'present' : 'unavailable';
  }
  function key(event: KeyboardEvent, down: boolean) {
    const name = event.key.toLowerCase();
    if (!movementKeys.has(name)) return;
    if (!down) keys.release(name);
    if (!active() || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (down) keys.press(name);
    event.preventDefault();
  }

  try {
    const visual = Object.freeze({
      map: lease.visual.map,
      read: () => attached() ? lease.visual.read() : { status: 'unavailable' },
    });
    scene = mountDawnStarterEconomySceneView('r2-dawn-starter-economy-visual@1', three, root, visual, art);
    host.append(shell);
    updateView();
    pickup = mountR2DawnStarterPickupControls(pickupHost, {
      read: () => active() ? lease.pickup.read() : unavailable,
      activate(ticket) {
        if (!active()) return 'expired';
        const outcome = lease.pickup.activate(ticket);
        updateView();
        // The clicked panel displays its own result after this call returns.
        workbench?.refresh();
        return outcome;
      },
    });
    workbench = mountR2DawnStarterWorkbenchControls(workbenchHost, {
      read: () => active() ? lease.workbench.read() : unavailable,
      activate(ticket) {
        if (!active()) return 'expired';
        const outcome = lease.workbench.activate(ticket);
        updateView();
        pickup?.refresh();
        return outcome;
      },
    });
    touch = mountDawnCreekTouchPad(motion, {
      startStick(x, y) { if (active()) stick.begin(x, y); },
      moveStick(x, y) { if (active()) stick.moveTo(x, y); },
      endStick() { stick.end(); },
    });
    shell.addEventListener('keydown', event => key(event, true), { signal: life.signal });
    shell.addEventListener('keyup', event => key(event, false), { signal: life.signal });
    shell.addEventListener('blur', releaseInput, { signal: life.signal, capture: true });
    doc.addEventListener('visibilitychange', releaseInput, { signal: life.signal });
    doc.defaultView?.addEventListener('blur', releaseInput, { signal: life.signal });
    doc.defaultView?.addEventListener('pagehide', releaseInput, { signal: life.signal });

    return Object.freeze({
      refresh,
      step() {
        if (!active()) {
          refresh();
          return disposed || !lease.current() ? 'closed' : 'unavailable';
        }
        const { moveX, moveY } = mergeCmd(keys.nextCmd(), stick.vector());
        if (!moveX && !moveY) return 'idle';
        let scale = 0.25 / Math.max(1, Math.hypot(moveX, moveY));
        if (Math.hypot(moveX * scale, moveY * scale) > 0.25) scale *= 0.9999999999999998;
        const receipt = lease.move(moveX * scale, moveY * scale);
        // A blocked move may still slide to a corrected authoritative body.
        // Read that frame too; never apply the requested position ourselves.
        refresh();
        return receipt;
      },
      dispose,
    });
  } catch (error) {
    dispose();
    throw error;
  }
}

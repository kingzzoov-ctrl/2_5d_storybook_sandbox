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

type BrewPort = NonNullable<ReturnType<typeof claimDawnStarterJourney>>['brew'];
type BrewView = ReturnType<BrewPort['read']>;
type BrewResult = ReturnType<BrewPort['activate']>;
const potionName = '甜莓瞬回生命药水';

function brewText(view: BrewView) {
  switch (view.state) {
    case 'ready': return '需甜莓浓缩果酱 ×1、陶瓷空药水瓶 ×1。';
    case 'out-of-reach': return '走到甜莓药缸旁才能酿制。';
    case 'full': return '这次行程的药水袋已满。';
    case 'downed': return '现在无法站立，不能酿制。';
    case 'closed': return '这次药剂行程已结束。';
    case 'missing-ingredients': {
      const missing: string[] = [];
      if (view.missingJam) missing.push('甜莓浓缩果酱');
      if (view.missingBottle) missing.push('陶瓷空药水瓶');
      return '还缺' + missing.join('、') + '。';
    }
    default: return '暂时无法查看酿制条件。';
  }
}

function mountBrew(host: HTMLElement, port: BrewPort) {
  const doc = host.ownerDocument, section = doc.createElement('section');
  section.setAttribute('aria-label', '甜莓药缸');
  const title = doc.createElement('h2'), note = doc.createElement('p'), status = doc.createElement('p');
  title.textContent = '甜莓药缸';
  note.textContent = '使用本场配给的练习材料，药水不写入长期存档。';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  status.tabIndex = -1;
  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = '酿制' + potionName;
  button.style.minBlockSize = '44px';
  button.style.minInlineSize = '44px';
  button.style.maxInlineSize = '100%';
  button.style.whiteSpace = 'normal';
  button.hidden = button.disabled = true;
  section.append(title, note, status, button);
  host.append(section);
  let ticket: object | null = null, disposed = false, inAction = false, revision = 0;

  function render(feedback?: string) {
    if (disposed) return;
    const request = ++revision;
    ticket = null;
    let v: BrewView = unavailable;
    try { v = port.read(); } catch { /* No previous offer survives a failed read. */ }
    if (disposed || request !== revision) return;
    if (v.state === 'ready') ticket = v.ticket;
    const hadFocus = doc.activeElement === button;
    button.hidden = button.disabled = ticket === null;
    const text = feedback ?? brewText(v);
    if (status.textContent !== text) status.textContent = text;
    if (hadFocus && button.disabled) status.focus({ preventScroll: true });
  }
  function click() {
    if (disposed || inAction || ticket === null || !host.isConnected
      || section.parentNode !== host || button.parentNode !== section) return;
    const own = ticket, request = revision;
    ticket = null;
    inAction = true;
    let result: BrewResult = 'unconfirmed';
    try { result = port.activate(own); } catch { /* Show only that the outcome was unconfirmed. */ }
    finally { inAction = false; }
    if (disposed || request !== revision) return;
    render(result === 'brewed' ? '已酿成' + potionName + '。'
      : result === 'unconfirmed' ? '本次酿制未确认，请查看本场药水。'
      : '现在不能酿制，请查看药缸和材料。');
  }
  button.addEventListener('click', click);
  render();
  return Object.freeze({
    refresh: () => render(),
    dispose() {
      if (disposed) return;
      disposed = true;
      revision++;
      ticket = null;
      button.disabled = button.hidden = true;
      button.removeEventListener('click', click);
      status.textContent = '';
      section.remove();
    },
  });
}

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
  const brewHost = doc.createElement('div');
  shell.setAttribute('aria-label', '晨曦镇 · 做一把斧');
  shell.tabIndex = 0;  // Keyboard only while focus belongs to this journey.
  shell.style.maxInlineSize = '100%';
  heading.textContent = '晨曦镇：第一把斧';
  warning.setAttribute('role', 'status');
  warning.setAttribute('aria-live', 'polite');
  shell.append(heading, warning, motion, pickupHost, workbenchHost, brewHost);
  const claimed = claimDawnStarterJourney(seat);
  if (!claimed) throw new Error('An available same-seat Dawn journey reference is required');
  const lease = claimed;
  roots.add(host);

  const life = new AbortController(), keys = new InputSource(), stick = new AnalogStick({ maxRadius: STICK_RADIUS_PX });
  let scene: ReturnType<typeof mountDawnStarterEconomySceneView> | undefined;
  let pickup: ReturnType<typeof mountR2DawnStarterPickupControls> | undefined;
  let workbench: ReturnType<typeof mountR2DawnStarterWorkbenchControls> | undefined;
  let brew: ReturnType<typeof mountBrew> | undefined;
  let touch: ReturnType<typeof mountDawnCreekTouchPad> | undefined;
  let disposed = false, visible = false;
  const attached = () => !disposed && host.isConnected && !doc.hidden
    && shell.parentNode === host && motion.parentNode === shell
    && pickupHost.parentNode === shell && workbenchHost.parentNode === shell && brewHost.parentNode === shell;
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
    safely(() => brew?.dispose());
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
    brew?.refresh();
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
        brew?.refresh();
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
        brew?.refresh();
        return outcome;
      },
    });
    brew = mountBrew(brewHost, {
      read: () => active() ? lease.brew.read() : unavailable,
      activate(ticket) {
        if (!active()) return 'expired';
        const outcome = lease.brew.activate(ticket);
        updateView();
        pickup?.refresh();
        workbench?.refresh();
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

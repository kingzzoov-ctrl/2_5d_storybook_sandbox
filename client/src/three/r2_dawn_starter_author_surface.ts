/** Separate author-owned entry for an already assembled Dawn starter seat.
 * No default mount, network, identity, renderer start, or simulation clock. */
import type { DawnStarterJourneyRef } from '../../../shared/types/dawn_starter_journey_seat.ts';
import { TICK_MS } from '../../../shared/types/physics.ts';
import { mountDawnStarterJourney } from './r2_dawn_starter_journey_scene.ts';

const PROFILE = 'r2-dawn-starter-author-surface@1';
const TITLE = '晨曦镇 · 本地工程演练';
const mounted = new WeakSet<HTMLElement>();
type Journey = ReturnType<typeof mountDawnStarterJourney>;
type OriginalOptions = Parameters<typeof mountDawnStarterJourney>[0];
type Options = Readonly<Pick<OriginalOptions, 'three' | 'root' | 'art'> & {
  profile: typeof PROFILE;
  host: HTMLElement;
  seat: DawnStarterJourneyRef;
}>;
type Stage = 'ready' | 'running' | 'stopped' | 'background' | 'unavailable';
type Request = { id: number | null };
type Run = { scene: Journey; pending: Request | null; sampledAt: number | null; seenAt: number | null };
const text: Record<Stage, string> = {
  ready: '尚未开始本地演练。',
  running: '本地演练进行中。未连接账号或房间。',
  stopped: '已退出演练画面；没有关闭或重开席位。',
  background: '画面已离开或进入后台。返回后可明确重新开始。',
  unavailable: '本地席位或画面暂不可用。未连接账号或房间。',
};
const safely = (run: () => unknown) => { try { run(); } catch { /* unwind remaining owned resources */ } };

/** Trusted author only: the issuer and mount must share the same runtime and
 * seat-module instance. A transported ref or separately bundled registry will
 * not work. This shell owns its viewport and input sampling, not the world,
 * simulation clock, durable state, or supplied seat. */
export function mountDawnStarterAuthorSurface(options: Options) {
  if (options.profile !== PROFILE) throw new Error('An explicit local author surface is required');
  const { host, root, three, art, seat } = options;
  const doc = host.ownerDocument, ownerWindow = doc.defaultView;
  if (!host.isConnected || !ownerWindow || mounted.has(host)
      || typeof ownerWindow.requestAnimationFrame !== 'function'
      || typeof ownerWindow.cancelAnimationFrame !== 'function') {
    throw new Error('A connected, unused author host with frame scheduling is required');
  }
  const win = ownerWindow;
  const shell = doc.createElement('section'), header = doc.createElement('h1');
  const intro = doc.createElement('p'), status = doc.createElement('p');
  const start = doc.createElement('button'), leave = doc.createElement('button'), viewport = doc.createElement('div');
  shell.setAttribute('aria-label', TITLE);
  shell.style.maxInlineSize = '100%';
  header.textContent = TITLE;
  intro.textContent = '仅供同进程本地验证，不是正式游戏。方向键或触控只作用于当前演练。';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  start.textContent = '开始本地演练';
  leave.textContent = '退出本地演练';
  for (const button of [start, leave]) {
    button.type = 'button';
    button.style.minBlockSize = '44px';
    button.style.minInlineSize = '44px';
    button.style.maxInlineSize = '100%';
    button.style.whiteSpace = 'normal';
  }
  shell.append(header, intro, status, start, leave, viewport);

  const events = new AbortController();
  let disposed = false, starting = false, revision = 0;
  let active: Run | null = null;
  const attached = () => !disposed && host.isConnected && host.ownerDocument === doc && shell.parentNode === host
    && viewport.parentNode === shell && status.parentNode === shell && start.parentNode === shell && leave.parentNode === shell;
  const foreground = () => attached() && !doc.hidden;
  function paint(stage: Stage) {
    const running = stage === 'running';
    start.disabled = start.hidden = running;
    leave.disabled = leave.hidden = !running;
    viewport.hidden = !running;
    if (status.textContent !== text[stage]) status.textContent = text[stage];
  }

  function end(stage: Exclude<Stage, 'running' | 'ready'>, returnFocus = false) {
    revision++;
    const run = active;
    active = null; // Old callbacks cannot act, even if the platform delivers a canceled one.
    if (run) {
      const id = run.pending?.id;
      run.pending = null;
      if (id !== undefined && id !== null) safely(() => win.cancelAnimationFrame(id));
      safely(() => run.scene.dispose()); // Releases the lease, never closes the actual seat.
    }
    if (!disposed) paint(stage);
    if (returnFocus && foreground()) safely(() => start.focus({ preventScroll: true }));
  }

  function schedule(run: Run) {
    if (active !== run || run.pending !== null) return;
    const request: Request = { id: null };
    run.pending = request;
    request.id = win.requestAnimationFrame(now => {
      if (active !== run || run.pending !== request) return;
      run.pending = null;
      if (!foreground()) { end('background'); return; }
      if (!Number.isFinite(now) || now < 0 || now >= Number.MAX_SAFE_INTEGER
          || (run.seenAt !== null && now < run.seenAt)) { end('unavailable'); return; }
      run.seenAt = now;
      try {
        if (run.sampledAt === null) run.sampledAt = now;
        else if (now - run.sampledAt >= TICK_MS) {
          run.sampledAt = now;
          // At most one current input sample. No catch-up, automatic actions
          // or engine frame advancement from browser time or an idle tick.
          const outcome = run.scene.step();
          if (active !== run) return;
          if (outcome === 'closed' || outcome === 'unavailable') { end('unavailable'); return; }
        }
        schedule(run);
      } catch { if (active === run) end('unavailable'); }
    });
  }

  function open() {
    if (!foreground() || active || starting) return;
    starting = true;
    const mark = ++revision;
    let trial: Journey | null = null;
    try {
      trial = mountDawnStarterJourney({ profile: 'r2-dawn-starter-detached-journey@1', host: viewport, root, three, art, seat });
      if (mark !== revision) return;
      if (!foreground()) { end('background'); return; }
      const present = trial.refresh() === 'present';
      if (mark !== revision) return;
      if (!foreground()) { end('background'); return; }
      if (!present) { end('unavailable'); return; }
      const run: Run = { scene: trial, pending: null, sampledAt: null, seenAt: null };
      trial = null; // Owning this exact lease moves to the active run.
      active = run;
      paint('running');
      schedule(run);
      const target = viewport.firstElementChild;
      const focus = target && 'focus' in target ? target.focus : null;
      if (target?.parentNode === viewport && typeof focus === 'function') {
        safely(() => focus.call(target, { preventScroll: true }));
      }
    } catch { if (mark === revision) end('unavailable'); }
    finally {
      if (trial) safely(() => trial?.dispose());
      starting = false;
    }
  }
  function hide() { if (active || starting) end('background'); }
  function refresh() {
    if (disposed) return 'disposed';
    const run = active;
    if (!run) return 'stopped';
    if (!foreground()) { end('background'); return 'stopped'; }
    try {
      if (run.scene.refresh() === 'present') return active === run ? 'running' : 'stopped';
    } catch { /* An unavailable scene must not remain mounted. */ }
    if (active === run) end('unavailable');
    return 'unavailable';
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    end('stopped');
    safely(() => events.abort());
    safely(() => shell.remove());
    mounted.delete(host);
  }

  mounted.add(host);
  try {
    paint('ready');
    host.append(shell);
    start.addEventListener('click', open, { signal: events.signal });
    leave.addEventListener('click', () => { if (active && foreground()) end('stopped', true); }, { signal: events.signal });
    doc.addEventListener('visibilitychange', () => { if (doc.hidden) hide(); }, { signal: events.signal });
    win.addEventListener('pagehide', hide, { signal: events.signal });
    return Object.freeze({ refresh, dispose });
  } catch (error) { dispose(); throw error; }
}

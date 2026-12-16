/** A private action strip for a single explicitly supplied Dawn fixture seat.
 * Standard button click works for touch and keyboard; there are no synthetic
 * movement listeners, gesture shortcuts, scene picking, or default mounting. */
type PickupKind = 'branch' | 'pebble';
type PickupChoice = Readonly<{ kind: PickupKind; ticket: object }>;
type PickupState = 'no-nearby' | 'already-picked' | 'downed' | 'closed' | 'unavailable';
type PickupView = Readonly<{ state: PickupState } | { state: 'ready'; choices: readonly PickupChoice[] }>;
type PickupResult = 'picked' | 'expired' | 'not-available' | 'unconfirmed';

export interface R2DawnStarterPickupPort {
  read(): PickupView;
  activate(ticket: object): PickupResult;
}

const titleText = '拾取附近的起步材料';
const stateText = {
  'ready': '选一样身边的材料拾取。',
  'no-nearby': '靠近散落的干枝或圆石后再拾取。',
  'already-picked': '这里的起步材料已经捡过。',
  'downed': '现在无法站立，不能拾取。',
  'closed': '这次拾取行程已结束。',
  'unavailable': '暂时无法查看附近的材料。',
} as const;
const names = { branch: '干枝', pebble: '圆石' } as const;
const mounted = new WeakSet<HTMLElement>();
const unavailable = (): PickupView => ({ state: 'unavailable' });

function read(port: R2DawnStarterPickupPort): PickupView {
  try {
    const source = port.read();
    if (source.state !== 'ready')
      return Object.hasOwn(stateText, source.state) ? { state: source.state } : unavailable();
    const choices: readonly PickupChoice[] = source.choices;
    if (!Array.isArray(choices) || choices.length < 1 || choices.length > 4) return unavailable();
    const valid: PickupChoice[] = [];
    for (const { kind, ticket } of choices) {
      if ((kind !== 'branch' && kind !== 'pebble') || ticket === null || typeof ticket !== 'object') return unavailable();
      valid.push({ kind, ticket });
    }
    return { state: 'ready', choices: valid };
  } catch {
    return unavailable();
  }
}

export function mountR2DawnStarterPickupControls(host: HTMLElement, port: R2DawnStarterPickupPort) {
  if (mounted.has(host)) throw new Error('Pickup controls already mounted on this host');
  const doc = host.ownerDocument;
  const section = doc.createElement('section');
  section.setAttribute('aria-label', titleText);
  section.style.maxInlineSize = '100%';
  const heading = doc.createElement('h2');
  heading.textContent = titleText;
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  status.tabIndex = -1;
  const actions = doc.createElement('div');
  actions.style.display = 'flex';
  actions.style.flexWrap = 'wrap';
  actions.style.gap = '0.5rem';
  section.append(heading, status, actions);
  host.append(section);
  mounted.add(host);

  let generation = 0, disposed = false, acting = false;
  const buttons: { node: HTMLButtonElement; click: () => void }[] = [];

  function eraseButtons() {
    for (const { node, click } of buttons) {
      node.removeEventListener('click', click);
      node.textContent = '';
      node.remove();
    }
    buttons.length = 0;
  }

  function refresh(feedback?: string): PickupView['state'] | 'superseded' {
    if (disposed) return 'closed';
    const request = ++generation;
    const restoreFocus = buttons.some(({ node }) => node === doc.activeElement);
    eraseButtons();
    const snapshot = read(port);
    if (disposed || generation !== request) return 'superseded';
    const text = feedback ?? stateText[snapshot.state];
    if (status.textContent !== text) status.textContent = text;

    if (snapshot.state === 'ready') {
      for (const { kind, ticket } of snapshot.choices) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.textContent = '拾起' + names[kind];
        button.style.minBlockSize = '44px';
        button.style.minInlineSize = '44px';
        button.style.maxInlineSize = '100%';
        button.style.whiteSpace = 'normal';
        const click = () => {
          if (disposed || acting || generation !== request || !host.isConnected
            || section.parentNode !== host || actions.parentNode !== section || button.parentNode !== actions) return;
          acting = true;
          let result: PickupResult = 'unconfirmed';
          try { result = port.activate(ticket); } catch { /* report only an unconfirmed outcome */ }
          finally { acting = false; }
          if (disposed || generation !== request) return;
          refresh(result === 'picked' ? '已拾起' + names[kind] + '。'
            : result === 'expired' || result === 'not-available' ? '现在不能拾取这份材料。请查看身边的物品。'
            : '本次拾取未确认，请查看现场。');
        };
        button.addEventListener('click', click);
        buttons.push({ node: button, click });
        actions.append(button);
      }
    }
    if (restoreFocus) (buttons[0]?.node ?? status).focus({ preventScroll: true });
    return snapshot.state;
  }
  refresh();

  return Object.freeze({
    // Refresh on a relevant motion or seat-state change, not an animation tick.
    refresh: () => refresh(),
    dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      eraseButtons();
      status.textContent = '';
      section.remove();
      mounted.delete(host);
    },
  });
}

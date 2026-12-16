/** One explicitly mounted first-axe action for the same private Dawn fixture
 * body. Presentation neither discovers a station nor grants crafting authority. */
type Amount = Readonly<{ wood: number; stone: number }>;
type State = 'out-of-reach' | 'downed' | 'closed' | 'unavailable' | 'made';
type View = Readonly<{ state: State } | { state: 'missing-materials'; missing: Amount } | { state: 'ready'; cost: Amount; ticket: object }>;
type Result = 'made' | 'already-made' | 'expired' | 'not-available' | 'unconfirmed';

export interface R2DawnStarterWorkbenchPort {
  read(): View;
  activate(ticket: object): Result;
}

const quiet = {
  'out-of-reach': '走到木工营造台旁才能制作。',
  'downed': '现在无法站立，不能制作。',
  'closed': '这次木工行程已结束。',
  'unavailable': '暂时无法查看制作条件。',
  'made': '这份行程已经做过暖松石刃斧。',
} as const;
const mounted = new WeakSet<HTMLElement>();
const amount = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 99;
const unavailable = (): View => ({ state: 'unavailable' });

function present(port: R2DawnStarterWorkbenchPort): View {
  try {
    const row = port.read(), state = row.state;
    if (state === 'ready') {
      const { ticket, cost: { wood, stone } } = row;
      return amount(wood) && amount(stone) && wood > 0 && stone > 0 && ticket !== null && typeof ticket === 'object'
        ? { state, cost: { wood, stone }, ticket } : unavailable();
    }
    if (state === 'missing-materials') {
      const { wood, stone } = row.missing;
      return amount(wood) && amount(stone) && wood + stone > 0 ? { state, missing: { wood, stone } } : unavailable();
    }
    return typeof state === 'string' && Object.hasOwn(quiet, state) ? { state } : unavailable();
  } catch { return unavailable(); }
}

function supplies({ wood, stone }: Amount) {
  const parts: string[] = [];
  if (wood) parts.push('暖松木料 ×' + wood);
  if (stone) parts.push('云母圆石 ×' + stone);
  return parts.join('、');
}
function text(v: View) {
  if (v.state === 'ready') return '制作会用掉' + supplies(v.cost) + '。';
  if (v.state === 'missing-materials') return '还缺' + supplies(v.missing) + '。';
  return quiet[v.state];
}

export function mountR2DawnStarterWorkbenchControls(host: HTMLElement, port: R2DawnStarterWorkbenchPort) {
  if (mounted.has(host)) throw new Error('Workbench controls already mounted on this host');
  const doc = host.ownerDocument, section = doc.createElement('section');
  section.setAttribute('aria-label', '木工营造台：暖松石刃斧');
  section.style.maxInlineSize = '100%';
  const title = doc.createElement('h2'), state = doc.createElement('p'), make = doc.createElement('button');
  title.textContent = '木工营造台';
  state.setAttribute('role', 'status');
  state.setAttribute('aria-live', 'polite');
  state.setAttribute('aria-atomic', 'true');
  state.tabIndex = -1;
  make.type = 'button';
  make.textContent = '制作暖松石刃斧';
  make.style.minBlockSize = '44px';
  make.style.minInlineSize = '44px';
  make.style.maxInlineSize = '100%';
  make.style.whiteSpace = 'normal';
  make.hidden = make.disabled = true;
  section.append(title, state, make);
  host.append(section);
  mounted.add(host);

  let disposed = false, acting = false, generation = 0, offer: object | null = null;
  function render(feedback?: string): View['state'] | 'superseded' {
    if (disposed) return 'closed';
    const current = ++generation;
    offer = null;
    const v = present(port);
    if (disposed || current !== generation) return 'superseded';
    if (v.state === 'ready') offer = v.ticket;
    const focused = doc.activeElement === make;
    make.hidden = make.disabled = offer === null;
    const nextText = feedback ?? text(v);
    if (state.textContent !== nextText) state.textContent = nextText;
    if (focused && make.disabled) state.focus({ preventScroll: true });
    return v.state;
  }
  const click = () => {
    if (disposed || acting || offer === null || !host.isConnected || section.parentNode !== host || make.parentNode !== section) return;
    const ticket = offer, current = generation;
    offer = null;
    acting = true;
    let result: Result = 'unconfirmed';
    try { result = port.activate(ticket); } catch { /* only an unconfirmed outcome is presented */ }
    finally { acting = false; }
    if (disposed || current !== generation) return;
    render(result === 'made' ? '已制作暖松石刃斧。'
      : result === 'already-made' ? quiet.made
      : result === 'expired' || result === 'not-available' ? '现在不能制作，请查看工台与材料。'
      : '本次制作未确认，请查看自己的材料和制作记录。');
  };
  make.addEventListener('click', click);
  render();
  return Object.freeze({
    refresh: () => render(),
    dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      offer = null;
      make.hidden = make.disabled = true;
      make.removeEventListener('click', click);
      state.textContent = '';
      section.remove();
      mounted.delete(host);
    },
  });
}

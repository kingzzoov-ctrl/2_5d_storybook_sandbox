/** One opt-in, read-only card for the already-authorized #766 history port.
 * No player selector, token use, world reads, write actions or transport.
 */
export interface R2CreekHistoryReadPort { read(): unknown }
type CardState = 'idle' | 'empty' | 'history' | 'closed' | 'unavailable' | 'invalid';
type Model = Readonly<{ state: CardState; labels: readonly string[] }>;
const STAGES = ['accepted', 'prepared-checkpoint', 'work', 'witnessed'] as const;
const VIEW = ['status', 'source', 'mode', 'milestones', 'token', 'acknowledged'] as const;
const own = (o: object, key: string): unknown => {
  const d = Object.getOwnPropertyDescriptor(o, key);
  return d && Object.hasOwn(d, 'value') ? d.value : undefined;
};
function exact(value: unknown, fields: readonly string[]): value is object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return (proto === Object.prototype || proto === null)
    && Reflect.ownKeys(value).length === fields.length
    && fields.every(k => own(value, k) !== undefined);
}
const plain = (state: CardState): Model => ({ state, labels: [] });

function project(view: unknown): Model {
  // Shape is only a presentation guard. Authorization belongs to the bound
  // server read closure provided by the installer, not to strings in this card.
  if (exact(view, ['status', 'reason']) && own(view, 'status') === 'denied') {
    const reason = own(view, 'reason');
    if (reason === 'STORY_HISTORY_CLOSED') return plain('closed');
    if (reason === 'STORY_JOURNAL_UNAVAILABLE') return plain('unavailable');
    return plain('invalid');
  }
  if (!exact(view, VIEW) || own(view, 'status') !== 'story-history'
    || own(view, 'source') !== 'creek-bay-private-journal' || own(view, 'mode') !== 'history-only'
    || typeof own(view, 'acknowledged') !== 'boolean') return plain('invalid');
  const ignoredToken = own(view, 'token');
  const steps = own(view, 'milestones');
  if (typeof ignoredToken !== 'object' || ignoredToken === null || !Array.isArray(steps)) return plain('invalid');
  const count = own(steps, 'length');
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > STAGES.length) return plain('invalid');
  const labels: string[] = [];
  let workMode: 'original' | 'equivalent' | null = null;
  for (let i = 0; i < count; i++) {
    const row = own(steps, String(i));
    if (!exact(row, ['stage', 'route', 'workMode']) || own(row, 'stage') !== STAGES[i]
      || own(row, 'route') !== 'courier') return plain('invalid');
    const mode = own(row, 'workMode');
    if (i < 2) {
      if (mode !== null) return plain('invalid');
      labels.push(i === 0 ? '已接护送工单' : '已在现场核对准备');
    } else if (i === 2) {
      if (mode !== 'original' && mode !== 'equivalent') return plain('invalid');
      workMode = mode;
      labels.push(mode === 'original' ? '已完成本人的交件工作' : '已完成等价复查');
    } else {
      if (mode !== workMode || workMode === null) return plain('invalid');
      labels.push('已写下本人的水势见证');
    }
  }
  return labels.length ? { state: 'history', labels } : plain('empty');
}

const CARD_TITLE = '我的溪湾手账';
const NOTE = '只读历史。不恢复现场，也不表示可以领奖。';
const statusText: Readonly<Record<Exclude<CardState, 'history'>, string>> = {
  idle: '手账尚未连接。',
  empty: '还没有个人历史记录。',
  closed: '这份手账已关闭。',
  unavailable: '暂时无法读取这份手账。',
  invalid: '手账格式不兼容，暂不显示。',
};
const mounted = new WeakSet<HTMLElement>();

/** Owns only nodes it creates under the explicitly supplied host. It never
 * saves the last port, consumes its token, or closes/acknowledges that port.
 */
export function mountR2CreekHistoryCard(host: HTMLElement) {
  if (mounted.has(host)) throw new Error('Private history card already mounted on this host');
  const d = host.ownerDocument;
  const card = d.createElement('section');
  card.setAttribute('aria-label', CARD_TITLE);
  card.tabIndex = 0; // Keyboard focus for a read-only region; there is no fake action.
  const title = d.createElement('h2');
  title.textContent = CARD_TITLE;
  const note = d.createElement('p');
  note.textContent = NOTE;
  const status = d.createElement('p');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  status.textContent = statusText.idle;
  const body = d.createElement('div');
  card.append(title, note, status, body);
  host.append(card);
  mounted.add(host);

  let generation = 0, disposed = false;
  const writtenRows: HTMLLIElement[] = [];
  function erase() {
    for (const li of writtenRows) li.textContent = '';
    writtenRows.length = 0;
    body.replaceChildren();
    status.textContent = statusText.idle;
  }
  function read(port: R2CreekHistoryReadPort | null): Model {
    if (port === null) return plain('idle');
    let view: unknown;
    try { view = port.read(); } catch { return plain('unavailable'); }
    try { return project(view); } catch { return plain('invalid'); }
  }
  return Object.freeze({
    show(port: R2CreekHistoryReadPort | null): CardState | 'superseded' {
      if (disposed) return 'closed';
      const request = ++generation;
      // Clear prior actor lines even if the next read throws or is superseded.
      erase();
      const model = read(port);
      if (disposed || generation !== request) return 'superseded';
      status.textContent = model.state === 'history' ? '已核验 ' + model.labels.length + ' 条个人记录。' : statusText[model.state];
      if (model.labels.length) {
        const history = d.createElement('ol');
        history.setAttribute('aria-label', '本人已核验的记录，按发生顺序');
        for (const label of model.labels) {
          const item = d.createElement('li');
          item.textContent = label;
          history.append(item);
          writtenRows.push(item);
        }
        body.append(history);
      }
      return model.state;
    },
    clear() {
      if (!disposed) { generation++; erase(); }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      erase();
      card.remove();
      mounted.delete(host);
    },
  });
}

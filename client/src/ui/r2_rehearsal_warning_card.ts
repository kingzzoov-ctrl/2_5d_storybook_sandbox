/** Read-only display of #778 or #780 from an already scoped, synchronous
 * read closure. This client does not acquire a seat, drive a rehearsal, make
 * safety/path decisions, or claim progress. Remaining values are local
 * exercise actions, not seconds or live gameplay time.
 */
type XY = Readonly<{ x: number; y: number }>;
type Foot = XY & Readonly<{ z: number }>;
type SharedOutcome = 'not-demonstrated' | 'unavailable' | null;
type OrchardRead = Readonly<{
  position: Foot | null;
  outcome: SharedOutcome | 'cleared-circle' | 'inside-circle';
  crab: XY | null;
  warning: (XY & Readonly<{
    radius: number; ticksRemaining: number; label: '铁钳圈 · 侧步避开';
  }>) | null;
}>;
const DIRECTIONS = ['东', '东南', '南', '西南', '西', '西北', '北', '东北'] as const;
type Direction = typeof DIRECTIONS[number];
type Fan = XY & Readonly<{
  kind: 'sector'; radius: number; degrees: number; arcDegrees: number; direction: Direction;
}>;
type WindpassRead = Readonly<{
  status: 'view';
  position: Foot | null;
  active: boolean;
  outcome: SharedOutcome | 'cleared-fans' | 'inside-fans' | 'withdrew';
  warning: Readonly<{
    remaining: number; label: '三道纸扇；从扇缘侧步'; fans: readonly Fan[];
  }> | null;
}> | Readonly<{ status: 'denied'; reason: 'foreign-seat' }>;

export type R2RehearsalWarningReadSource =
  | Readonly<{ kind: 'orchard-bank'; read(): OrchardRead }>
  | Readonly<{ kind: 'windpass-fox'; read(): WindpassRead }>;

type Phase = 'unbound' | 'idle' | 'waiting' | 'warning' | 'result' | 'unavailable';
type Display = Readonly<{ phase: Phase; message: string; actions?: number }>;
const unbound: Display = { phase: 'unbound', message: '尚未连接演练。' };
const unavailable: Display = { phase: 'unavailable', message: '暂时没有可显示的演练信息。' };
const plain = (phase: Phase, message: string): Display => ({ phase, message });

const field = (o: object, key: PropertyKey): unknown => {
  const d = Object.getOwnPropertyDescriptor(o, key);
  return d && Object.hasOwn(d, 'value') ? d.value : undefined;
};
function exact(value: unknown, keys: readonly string[]): value is object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return (proto === Object.prototype || proto === null) &&
    Reflect.ownKeys(value).length === keys.length && keys.every(key => field(value, key) !== undefined);
}
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const steps = (n: unknown, max: number): n is number => finite(n) && Number.isInteger(n) && n > 0 && n <= max;
const point = (value: unknown, withZ = false): boolean =>
  exact(value, withZ ? ['x', 'y', 'z'] : ['x', 'y']) &&
  finite(field(value, 'x')) && finite(field(value, 'y')) && (!withZ || finite(field(value, 'z')));
function cardinal(angle: number): Direction {
  // World X points east and Y points south. These are attack bearings, not navigation.
  return DIRECTIONS[((Math.round(angle / 45) % 8) + 8) % 8]!;
}

function orchard(raw: unknown): Display {
  if (!exact(raw, ['position', 'outcome', 'crab', 'warning']) || !point(field(raw, 'position'), true)) return unavailable;
  const crab = field(raw, 'crab'), warning = field(raw, 'warning'), result = field(raw, 'outcome');
  if (crab !== null && !point(crab)) return unavailable;
  if (warning !== null) {
    if (crab === null || result !== null || !exact(warning, ['x', 'y', 'radius', 'ticksRemaining', 'label']) ||
      !finite(field(warning, 'x')) || !finite(field(warning, 'y')) || field(warning, 'radius') !== 1 ||
      field(warning, 'label') !== '铁钳圈 · 侧步避开') return unavailable;
    const actions = field(warning, 'ticksRemaining');
    if (!steps(actions, 5)) return unavailable;
    return { phase: 'warning', message: '铁钳圈：圆形预警，尝试向圆外侧步。', actions };
  }
  if (crab !== null) return result === null ? plain('waiting', '河岸演练中，尚无铁钳圈预警。') : unavailable;
  switch (result) {
    case null: return plain('idle', '当前没有河岸预警。');
    case 'cleared-circle': return plain('result', '预警结束时，已离开铁钳圈。');
    case 'inside-circle': return plain('result', '预警结束时，仍在铁钳圈内。');
    case 'not-demonstrated': return plain('result', '本次未示范避开铁钳圈。');
    default: return unavailable;
  }
}

function windpass(raw: unknown): Display {
  if (!exact(raw, ['status', 'position', 'active', 'outcome', 'warning']) || field(raw, 'status') !== 'view' ||
    !point(field(raw, 'position'), true)) return unavailable;
  const active = field(raw, 'active'), outcome = field(raw, 'outcome'), warning = field(raw, 'warning');
  if (typeof active !== 'boolean') return unavailable;
  if (warning !== null) {
    if (!active || outcome !== null || !exact(warning, ['remaining', 'label', 'fans']) ||
      field(warning, 'label') !== '三道纸扇；从扇缘侧步') return unavailable;
    const actions = field(warning, 'remaining'), fans = field(warning, 'fans');
    if (!steps(actions, 8) || !Array.isArray(fans) || field(fans, 'length') !== 3) return unavailable;
    const bearings: Direction[] = [];
    let origin: XY | null = null;
    for (let i = 0; i < 3; i++) {
      const fan = field(fans, String(i));
      if (!exact(fan, ['kind', 'x', 'y', 'radius', 'degrees', 'arcDegrees', 'direction']) ||
        field(fan, 'kind') !== 'sector' || field(fan, 'radius') !== 8 || field(fan, 'arcDegrees') !== 30) return unavailable;
      const x = field(fan, 'x'), y = field(fan, 'y'), angle = field(fan, 'degrees');
      if (!finite(x) || !finite(y) || !finite(angle) || Math.abs(angle) > 360 ||
        (origin !== null && (x !== origin.x || y !== origin.y))) return unavailable;
      origin = { x, y };
      const bearing = cardinal(angle);
      if (field(fan, 'direction') !== bearing) return unavailable;
      bearings.push(bearing);
    }
    return { phase: 'warning',
      message: '三道纸扇：尝试从扇缘侧步。攻击朝向：' + bearings.join('、') + '，不是撤退路线。', actions };
  }
  if (active) return outcome === null ? plain('waiting', '纸扇演练中，尚无扇形预警。') : unavailable;
  switch (outcome) {
    case null: return plain('idle', '当前没有纸扇预警。');
    case 'cleared-fans': return plain('result', '预警结束时，已离开纸扇范围。');
    case 'inside-fans': return plain('result', '预警结束时，仍在纸扇范围内。');
    case 'not-demonstrated': return plain('result', '本次未示范避开纸扇。');
    case 'withdrew': return plain('result', '已退出纸扇演练。');
    default: return unavailable;
  }
}

function project(source: R2RehearsalWarningReadSource | null): Display {
  if (source === null) return unbound;
  try {
    // Shape checks prevent bogus or stale labels being rendered. They are not
    // auth: the trusted installer must already provide a bound read.
    switch (source.kind) {
      case 'orchard-bank': return orchard(source.read());
      case 'windpass-fox': return windpass(source.read());
      default: return unavailable;
    }
  } catch { return unavailable; }
}

const TITLE = '战斗演练提示';
const mounted = new WeakSet<HTMLElement>();
/** Explicitly mount in a caller-owned host; no event, clock or input binding. */
export function mountR2RehearsalWarningCard(host: HTMLElement) {
  if (mounted.has(host)) throw new Error('Rehearsal warning card already mounted');
  const doc = host.ownerDocument;
  const section = doc.createElement('section');
  section.tabIndex = 0;
  section.setAttribute('aria-label', TITLE);
  const heading = doc.createElement('h2');
  heading.textContent = TITLE;
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  status.textContent = unbound.message;
  const moves = doc.createElement('p');
  moves.setAttribute('aria-live', 'off');
  moves.hidden = true;
  section.append(heading, status, moves);
  host.append(section);
  mounted.add(host);

  let generation = 0, disposed = false;
  function paint(view: Display) {
    // Keep the live region and its text stable throughout the same warning.
    // The visible action budget remains separately readable, not announced every turn.
    if (status.textContent !== view.message) status.textContent = view.message;
    const next = view.actions === undefined ? '' : '剩 ' + view.actions + ' 次演练动作（等候、受阻也计；不是实时倒数）。';
    if (moves.textContent !== next) moves.textContent = next;
    moves.hidden = next === '';
  }
  return Object.freeze({
    show(source: R2RehearsalWarningReadSource | null): Phase | 'superseded' | 'closed' {
      if (disposed) return 'closed';
      const request = ++generation;
      const view = project(source);
      if (disposed || request !== generation) return 'superseded';
      paint(view);
      return view.phase;
    },
    clear() {
      if (!disposed) { generation++; paint(unbound); }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      paint(unbound);
      section.remove();
      mounted.delete(host);
    },
  });
}
